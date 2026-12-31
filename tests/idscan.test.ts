// ID scan end to end: OCR a card, match it to a dossier, create or update, then search every field.
import { beforeAll, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { Db } from '../src/main/db/sqlite'
import { migrate } from '../src/main/db/schema'
import { AuditService } from '../src/main/services/audit'
import { DocsService } from '../src/main/services/docs'
import { IdScanService } from '../src/main/services/idscan'
import { PhotosService } from '../src/main/services/photos'
import { ProfilesService } from '../src/main/services/profiles'
import { SettingsService } from '../src/main/services/settings'
import { FACE_POSSIBLE, faceScore } from '../src/main/lib/vision'
import type { IdFieldKey } from '../src/shared/types'

function makeCtx() {
  const db = new Db(':memory:')
  migrate(db)
  const settings = new SettingsService(db)
  const profiles = new ProfilesService(db, new AuditService(db), settings, randomBytes(32))
  const photos = new PhotosService(db)
  const docs = new DocsService(db)
  profiles.photoHook = (p, i, k) => photos.enqueue(p, i, k)
  profiles.ocrHook = (a, p) => docs.enqueue(a, p)
  const now = new Date().toISOString()
  db.run(
    `INSERT INTO users(id, username, username_lower, full_name, email, email_lower, password_hash, role, status, created_at, updated_at, created_by, preferences) VALUES ('u','admin','admin','A','a@e.com','a@e.com','x','admin','active',?,?,'u','{}')`,
    [now, now],
  )
  return { db, profiles, photos, docs, ids: new IdScanService(db, docs, photos, profiles), admin: { id: 'u', username: 'admin' } }
}

async function card(rows: string[], angle = 0): Promise<string> {
  const svg = `<svg width="900" height="480" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="480" fill="#dfe8ee"/>${rows.map((r, i) => `<text x="40" y="${70 + i * 64}" font-size="32" font-family="Arial, DejaVu Sans, sans-serif" fill="#1a1a1a">${r}</text>`).join('')}</svg>`
  const buf = await sharp(await sharp(Buffer.from(svg)).png().toBuffer()).rotate(angle).jpeg({ quality: 90 }).toBuffer()
  return `data:image/jpeg;base64,${buf.toString('base64')}`
}
const ROWS = ['NATIONAL ID CARD', 'Name: MARIA GONZALEZ', 'Date of Birth: 14 Mar 1990', 'ID No: 1990 2233 4455', 'Address: 12 Lake Road, Dhaka 1209']
/** Unit vector at a chosen distance from the first axis. */
const face = (distance: number) => {
  const v = Array.from({ length: 128 }, () => 0)
  v[0] = 1 - (distance * distance) / 2
  v[1] = Math.sqrt(1 - v[0] * v[0])
  return v
}
const search = (ctx: ReturnType<typeof makeCtx>, text: string) => ctx.profiles.list({ search: text, view: 'all-status', page: 1, pageSize: 10 }, 'u').rows.map((r) => r.fullName)

describe('ID scan', () => {
  let ctx: ReturnType<typeof makeCtx>
  let front: string
  let id: string
  beforeAll(async () => {
    ctx = makeCtx()
    front = await card(ROWS)
  })

  it('creates a dossier from a card, with the scan, face reference and avatar', async () => {
    const scan = await ctx.ids.scan({ images: [front] })
    expect(scan.type).toBe('id_card')
    expect(scan.angles).toEqual([0])
    expect(await ctx.ids.match({ fields: scan.fields, desc: face(0) })).toEqual([])
    const r = ctx.ids.apply({ type: scan.type, fields: scan.fields, images: [{ name: 'front.jpg', dataUrl: front }], face: { image: 0, desc: face(0) }, avatar: front }, ctx.admin)
    id = r.profileId
    expect(r.created).toBe(true)
    const d = ctx.profiles.get(id, ctx.admin)
    expect(d.basic).toMatchObject({ fullName: 'Maria Gonzalez', dob: '1990-03-14' })
    expect(d.address.street).toContain('12 Lake Road')
    expect(d.custom.fields.map((f) => [f.label, f.value])).toContainEqual(['ID card number', '1990 2233 4455'])
    expect(d.attachments).toHaveLength(1)
    expect(d.avatar).toBeTruthy()
    for (let i = 0; i < 200 && ctx.photos.status(ctx.admin).done < 2; i++) await new Promise((r) => setTimeout(r, 20))
    expect((await ctx.photos.matchFace('', null, face(0.1)))[0]).toMatchObject({ profileId: id, name: 'Maria Gonzalez' })
  }, 60_000)

  it('finds the person by any field on the card, and the card by its text', async () => {
    for (const q of ['Gonzalez', '199022334455', '1990 2233 4455', 'Lake Road', '1209', '1990-03-14']) expect(search(ctx, q), q).toEqual(['Maria Gonzalez'])
    for (let i = 0; i < 200 && !ctx.docs.search('Lake Road').length; i++) await new Promise((r) => setTimeout(r, 50))
    expect(ctx.docs.search('Lake Road')[0].profileId).toBe(id)
  }, 60_000)

  it('reads a card photographed sideways', async () => {
    const scan = await ctx.ids.scan({ images: [await card(ROWS, 90)] })
    expect(scan.fields.find((f) => f.key === 'documentNumber')?.value).toBe('1990 2233 4455')
    expect(scan.angles).toEqual([270])
    expect((await ctx.ids.match(scan))[0]).toMatchObject({ profileId: id, score: 100 })
  }, 60_000)

  it('updates the matched dossier with only the given fields', () => {
    const r = ctx.ids.apply({ profileId: id, type: 'id_card', fields: [{ key: 'street', value: '9 Hill Street' }, { key: 'gender', value: 'Female' }, { key: 'expiryDate', value: '2031-05-01' }], images: [{ name: 'back.jpg', dataUrl: front }] }, ctx.admin)
    expect(r).toMatchObject({ profileId: id, created: false, changes: 3 })
    const d = ctx.profiles.get(id, ctx.admin)
    expect(d.basic).toMatchObject({ fullName: 'Maria Gonzalez', dob: '1990-03-14', gender: 'Female' })
    expect(d.custom.fields).toHaveLength(2)
    expect(d.attachments).toHaveLength(2)
    expect(ctx.profiles.fieldHistory(id).some((h) => h.oldValue?.includes('Lake Road') && h.newValue === '9 Hill Street')).toBe(true)
    expect(search(ctx, 'Hill Street')).toEqual(['Maria Gonzalez'])
    expect(search(ctx, 'Lake')).toEqual([])
  })

  it('ranks matches by evidence and flags contradictions', async () => {
    const doc = (o: Partial<Record<IdFieldKey, string>>) => Object.entries(o).map(([key, value]) => ({ key: key as IdFieldKey, value }))
    const best = async (o: Partial<Record<IdFieldKey, string>>, desc?: number[]) => (await ctx.ids.match({ fields: doc(o), desc }))[0]
    expect((await best({ fullName: 'GONZALEZ MARIA', dob: '1990-03-14' })).score).toBe(95)
    expect((await best({ fullName: 'Maria Gonza1ez', dob: '1990-03-14' })).reasons).toContain('Similar name')
    expect((await best({ fullName: 'Maria Gonzalez' })).score).toBe(60)
    expect(await best({ fullName: 'Maria Gonzalez', dob: '1971-01-01' })).toMatchObject({ score: 40 })
    expect((await best({}, face(0.05))).reasons).toEqual(['Same face'])
    expect(await best({ fullName: 'Someone Else', dob: '1990-03-14' })).toBeUndefined()
  })

  it('writes nothing when any part is invalid', () => {
    const count = () => ctx.db.value<number>('SELECT COUNT(*) FROM profiles')
    const before = count()
    const base = { type: 'id_card' as const, fields: [{ key: 'fullName' as const, value: 'New Person' }] }
    expect(() => ctx.ids.apply({ ...base, images: [{ name: 'x', dataUrl: 'data:text/html;base64,AAAA' }] }, ctx.admin)).toThrow()
    expect(() => ctx.ids.apply({ ...base, images: [{ name: 'x', dataUrl: front }], avatar: 'data:text/html;base64,AAAA' }, ctx.admin)).toThrow()
    expect(() => ctx.ids.apply({ ...base, fields: [...base.fields, { key: 'dob', value: 'soon' }], images: [{ name: 'x', dataUrl: front }] }, ctx.admin)).toThrow()
    expect(count()).toBe(before)
  })
})

describe('face acceptance', () => {
  it('does not name strangers, and flags ambiguity', async () => {
    const ctx = makeCtx()
    const mk = async (name: string, d: number) => {
      const r = ctx.ids.apply({ type: 'id_card', fields: [{ key: 'fullName', value: name }], images: [{ name: 'a', dataUrl: await card([name]) }], face: { image: 0, desc: face(d) } }, ctx.admin)
      return r.profileId
    }
    const a = await mk('First Person', 0)
    // The photo queue has to finish before its rows are searchable.
    for (let i = 0; i < 200 && ctx.photos.status(ctx.admin).done < 1; i++) await new Promise((r) => setTimeout(r, 20))
    expect(await ctx.photos.matchFace('', null, face(0.22))).toEqual([]) // typical distance between two different people
    expect((await ctx.photos.matchFace('', null, face(0.08)))[0].profileId).toBe(a)
    await mk('Second Person', 0.02)
    for (let i = 0; i < 200 && ctx.photos.status(ctx.admin).done < 2; i++) await new Promise((r) => setTimeout(r, 20))
    expect((await ctx.photos.matchFace('', null, face(0.01)))[0].score).toBeLessThan(70)
    expect(faceScore(0.15)).toBe(85)
    expect(faceScore(FACE_POSSIBLE)).toBe(70)
  }, 60_000)
})

it('finds names written in any script', () => {
  const ctx = makeCtx()
  for (const n of ['José Muñoz', 'রহিম উদ্দিন']) ctx.ids.apply({ type: 'unknown', fields: [{ key: 'fullName', value: n }], images: [{ name: 'a', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] }, ctx.admin)
  expect(search(ctx, 'Muñoz')).toEqual(['José Muñoz'])
  expect(search(ctx, 'রহিম')).toEqual(['রহিম উদ্দিন'])
})
