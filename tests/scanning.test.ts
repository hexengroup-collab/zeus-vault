// Regression tests for image matching, face data storage and document OCR.
import { describe, it, expect } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { Db } from '../src/main/db/sqlite'
import { migrate } from '../src/main/db/schema'
import { SettingsService } from '../src/main/services/settings'
import { AuditService } from '../src/main/services/audit'
import { ProfilesService } from '../src/main/services/profiles'
import { PhotosService } from '../src/main/services/photos'
import { DocsService, prepareForOcr } from '../src/main/services/docs'
import { generatePassword } from '../src/main/lib/crypto'
import { IMAGE_MATCH_MIN, scoreToken, tokenizeImage } from '../src/main/lib/vision'
import type { ProfileInput } from '../src/shared/types'

const url = (b: Buffer, type: 'png' | 'jpeg' = 'png') => `data:image/${type};base64,${b.toString('base64')}`

/** A repeatable abstract picture; different seeds give unrelated pictures. */
function scene(seed: number): Buffer {
  const r = createHash('sha512').update(`scene-${seed}`).digest()
  let shapes = ''
  for (let i = 0; i < 10; i++) {
    const [x, y, s, a, b, c] = r.subarray(i * 6, i * 6 + 6)
    shapes += `<circle cx="${x}" cy="${y}" r="${10 + s / 5}" fill="rgb(${a},${b},${c})"/>`
  }
  return Buffer.from(`<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg"><rect width="256" height="256" fill="#888"/>${shapes}</svg>`)
}

function textImage(lines: string[], opts: { size?: number; bg?: string } = {}): Buffer {
  const size = opts.size ?? 42
  const text = lines.map((l, i) => `<text x="20" y="${(i + 1) * size * 1.6}" font-size="${size}" font-family="monospace" fill="black">${l}</text>`).join('')
  const w = Math.max(...lines.map((l) => l.length)) * size * 0.65 + 40
  const h = lines.length * size * 1.6 + size
  return Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${opts.bg ? `<rect width="100%" height="100%" fill="${opts.bg}"/>` : ''}${text}</svg>`)
}

function makeCtx() {
  const db = new Db(':memory:')
  migrate(db)
  const profiles = new ProfilesService(db, new AuditService(db), new SettingsService(db), randomBytes(32))
  const photos = new PhotosService(db)
  const docs = new DocsService(db)
  profiles.photoHook = (pid, iid, kind) => photos.enqueue(pid, iid, kind)
  profiles.ocrHook = (aid, pid) => docs.enqueue(aid, pid)
  const admin = { id: 'admin-id', username: 'admin' }
  const now = new Date().toISOString()
  db.run(
    `INSERT INTO users(id, username, username_lower, full_name, email, email_lower, password_hash, role, status, created_at, updated_at, created_by, preferences)
     VALUES (?,?,?,?,?,?,?,'admin','active',?,?,?,'{}')`,
    [admin.id, 'admin', 'admin', 'Admin', 'a@e.com', 'a@e.com', 'unused', now, now, admin.id],
  )
  const create = (name: string) =>
    profiles.create({
      basic: { fullName: name, username: name.toLowerCase().replace(/\s+/g, '.'), dob: '', gender: '', nationality: '', country: '', countryIso2: '', state: '', city: '', preferredLanguage: '', timezone: 'UTC', profileStatus: 'Active', categoryId: null, tags: [], notes: '' },
      contact: { primaryPhone: '', secondaryPhone: '', phoneCountryCode: '', primaryEmail: '', secondaryEmail: '', altEmail: '', website: '', contactPreference: '', socialLinks: [] },
      address: { street: '', apartment: '', city: '', state: '', postalCode: '', country: '', countryCode: '' },
      account: { loginUsername: '', loginEmail: '', password: '', clearPassword: false, accountProvider: '', accountCreatedAt: '', lastLogin: '', status: '', recoveryInfo: '', notes: '' },
      professional: { occupation: '', jobTitle: '', company: '', industry: '', website: '', workEmail: '', workPhone: '', notes: '' },
      custom: { fields: [], personalNotes: '', internalNotes: '', personalTags: [] },
    } as ProfileInput, admin).id
  return { db, profiles, photos, docs, admin, create }
}

async function until(fn: () => boolean, ms = 20_000) {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 40))
  }
}

describe('image similarity', () => {
  it('separates unrelated pictures from altered copies', async () => {
    const pngs = await Promise.all(Array.from({ length: 12 }, (_, i) => sharp(scene(i)).removeAlpha().png().toBuffer()))
    const tokens = await Promise.all(pngs.map((p) => tokenizeImage(url(p))))
    let falseMatches = 0
    for (let i = 0; i < tokens.length; i++) for (let j = 0; j < i; j++) if (scoreToken(tokens[i], tokens[j]).score >= IMAGE_MATCH_MIN) falseMatches++
    expect(falseMatches).toBeLessThanOrEqual(1) // of 66 pairs
    for (let i = 0; i < pngs.length; i++) {
      const copy = await sharp(pngs[i]).resize(120).jpeg({ quality: 50 }).toBuffer()
      expect(scoreToken(tokens[i], await tokenizeImage(url(copy, 'jpeg'))).score).toBeGreaterThanOrEqual(IMAGE_MATCH_MIN)
    }
  })

  it('ignores an alpha channel, greyscale storage and EXIF rotation', async () => {
    const plain = await sharp(scene(1)).removeAlpha().png().toBuffer()
    const ref = await tokenizeImage(url(plain))
    const alpha = await sharp(plain).ensureAlpha().png().toBuffer()
    expect(scoreToken(ref, await tokenizeImage(url(alpha))).score).toBeGreaterThan(99)

    const rotated = await sharp(await sharp(plain).rotate(90).toBuffer()).withMetadata({ orientation: 8 }).jpeg({ quality: 95 }).toBuffer()
    expect(scoreToken(ref, await tokenizeImage(url(rotated, 'jpeg'))).score).toBeGreaterThan(95)

    const grey = await tokenizeImage(url(await sharp(plain).toColourspace('b-w').png().toBuffer()))
    expect(grey.histogram.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5)
  })
})

describe('photo tokens', () => {
  it('honours the requested image kinds', async () => {
    const { photos, profiles, create, admin } = makeCtx()
    const id = create('Ada Lovelace')
    const img = url(await sharp(scene(2)).removeAlpha().png().toBuffer())
    profiles.setAvatar(id, img, admin)
    profiles.addGalleryImage(id, 'g.png', img, admin)
    await until(() => photos.profileTokens(id).filter((t) => t.status === 'done').length === 2)
    expect((await photos.search(img)).matches).toHaveLength(2)
    expect((await photos.search(img, { kinds: ['gallery'] })).matches.map((m) => m.kind)).toEqual(['gallery'])
    expect((await photos.search(img, { kinds: ['attachment'] })).matches).toHaveLength(0)
  })

  it('keeps face data on the photo it came from, even while that photo is queued', async () => {
    const { db, photos, profiles, create, admin } = makeCtx()
    const id = create('Ada Lovelace')
    const img = url(await sharp(scene(3)).removeAlpha().png().toBuffer())
    const first = profiles.addGalleryImage(id, 'a.png', img, admin)
    const second = profiles.addGalleryImage(id, 'b.png', img, admin)
    photos.saveDesc(id, [1, 0], 'gallery', first)
    photos.saveDesc(id, [0, 1], 'gallery', second)
    await until(() => photos.profileTokens(id).filter((t) => t.status === 'done').length === 2)
    const rows = db.all<{ image_id: string; face_desc: string; face_detected: number }>('SELECT image_id, face_desc, face_detected FROM photo_tokens WHERE profile_id=?', [id])
    expect(Object.fromEntries(rows.map((r) => [r.image_id, r.face_desc]))).toEqual({ [first]: '[1,0]', [second]: '[0,1]' })
    expect(rows.every((r) => r.face_detected === 1)).toBe(true)
    expect(() => photos.saveDesc(id, [1, 1], 'gallery')).toThrow()
  })

  it('drops the previous avatar token when the avatar changes', async () => {
    const { photos, profiles, create, admin } = makeCtx()
    const id = create('Ada Lovelace')
    profiles.setAvatar(id, url(await sharp(scene(4)).removeAlpha().png().toBuffer()), admin)
    profiles.setAvatar(id, url(await sharp(scene(5)).removeAlpha().png().toBuffer()), admin)
    await until(() => photos.profileTokens(id).every((t) => t.status === 'done'))
    expect(photos.profileTokens(id)).toHaveLength(1)
  })

  it('copies face data to another profile', async () => {
    const { photos, create } = makeCtx()
    const from = create('Ada Lovelace')
    const to = create('Ada Byron')
    await photos.saveFace(from, url(await sharp(scene(6)).removeAlpha().png().toBuffer()), null, [1, 0])
    expect(photos.inheritFaceData(to, from)).toEqual({ rows: 1 })
    expect(photos.profileTokens(to)).toHaveLength(1)
  })

  it('duplicates a profile that has photos', async () => {
    const { db, photos, profiles, create, admin } = makeCtx()
    const id = create('Ada Lovelace')
    profiles.setAvatar(id, url(await sharp(scene(8)).removeAlpha().png().toBuffer()), admin)
    photos.saveDesc(id, [1, 0], 'avatar')
    await until(() => photos.profileTokens(id)[0]?.status === 'done')
    const copy = profiles.duplicate(id, admin)
    expect(db.all('SELECT kind, face_desc FROM photo_tokens WHERE profile_id=?', [copy.id])).toEqual([{ kind: 'gallery', face_desc: '[1,0]' }])
  })

  it('resumes work interrupted by a shutdown', async () => {
    const { db, photos, profiles, create, admin } = makeCtx()
    const id = create('Ada Lovelace')
    profiles.setAvatar(id, url(await sharp(scene(7)).removeAlpha().png().toBuffer()), admin)
    await until(() => photos.profileTokens(id)[0]?.status === 'done')
    await new Promise((r) => setTimeout(r, 60))
    db.run(`UPDATE photo_tokens SET status='processing'`)
    photos.resume()
    await until(() => photos.profileTokens(id)[0]?.status === 'done')
  })
})

describe('document OCR', () => {
  it('reads transparent, small and rotated scans, and finds words across lines', async () => {
    const { db, docs, profiles, create, admin } = makeCtx()
    const id = create('Ada Lovelace')
    const add = (name: string, b: Buffer, type: 'png' | 'jpeg' = 'png') => profiles.addAttachment(id, name, `image/${type}`, url(b, type), 'documents', admin)
    add('transparent.png', await sharp(textImage(['PASSPORT 5521'])).png().toBuffer())
    add('small.png', await sharp(textImage(['INVOICE NUMBER 8842'], { size: 13, bg: 'white' })).png().toBuffer())
    const upright = await sharp(textImage(['HARBOUR', 'LICENCE'], { bg: 'white' })).png().toBuffer()
    add('phone.jpg', await sharp(await sharp(upright).rotate(90).toBuffer()).withMetadata({ orientation: 8 }).jpeg().toBuffer(), 'jpeg')
    await until(() => db.all(`SELECT 1 FROM document_text WHERE status IN ('done','failed')`).length === 3, 50_000)
    expect(docs.search('PASSPORT').map((h) => h.name)).toEqual(['transparent.png'])
    expect(docs.search('invoice 8842').map((h) => h.name)).toEqual(['small.png'])
    expect(docs.search('harbour licence').map((h) => h.name)).toEqual(['phone.jpg'])
    expect(docs.search('harbour passport')).toEqual([])
  }, 60_000)

  it('treats search wildcards as plain text', () => {
    const { docs } = makeCtx()
    expect(docs.search('100%_|')).toEqual([])
  })

  it('caps very large scans', async () => {
    const big = await sharp({ create: { width: 6000, height: 1500, channels: 3, background: 'white' } }).png().toBuffer()
    expect((await sharp(await prepareForOcr(url(big))).metadata()).width).toBe(4000)
  })
})

describe('bundled assets and secrets', () => {
  it('ships the MediaPipe WASM that matches the installed package', () => {
    // The JS and WASM halves must come from one release; a dependency bump alone only moves the JS.
    const pkg = path.resolve('node_modules/@mediapipe/tasks-vision/wasm')
    const shipped = path.resolve('src/renderer/public/wasm')
    const read = (dir: string, f: string) => {
      const b = fs.readFileSync(path.join(dir, f))
      return createHash('sha256').update(f.endsWith('.js') ? b.toString('utf8').replace(/\r\n/g, '\n') : b).digest('hex')
    }
    for (const f of fs.readdirSync(shipped)) expect(read(shipped, f), `${f}: copy it again from ${pkg}`).toBe(read(pkg, f))
  })

  it('generates passwords with every character class', () => {
    for (let i = 0; i < 50; i++) {
      const p = generatePassword(20)
      expect(p).toHaveLength(20)
      for (const cls of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/]) expect(p).toMatch(cls)
    }
  })
})
