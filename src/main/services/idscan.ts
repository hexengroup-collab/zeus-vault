// Identity document scanning: read the card, find who it belongs to, then
// create or update that dossier. Nothing is written until apply() is called.
import { COUNTRIES } from '../../shared/countries'
import { ID_SAME_PERSON } from '../../shared/types'
import type { CustomField, IdApplyInput, IdApplyResult, IdDocument, IdFieldKey, IdMatch, IdScanResult, ProfileDetail, ProfileInput } from '../../shared/types'
import type { Db } from '../db/sqlite'
import { AppError } from '../lib/errors'
import { parseIdDocument } from '../nlp/idcard'
import type { Actor } from './audit'
import type { DocsService } from './docs'
import type { PhotosService } from './photos'
import type { ProfilesService } from './profiles'

const MAX_IMAGES = 2
const MAX_BYTES = 12 * 1024 * 1024
const TYPE_LABEL: Record<IdDocument['type'], string> = { passport: 'Passport', driver_license: 'Driver licence', id_card: 'ID card', unknown: 'ID document' }
const KEYS: IdFieldKey[] = ['fullName', 'dob', 'gender', 'nationality', 'documentNumber', 'issueDate', 'expiryDate', 'street', 'city', 'state', 'postalCode', 'country']

const compact = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Word order differs between documents ("DOE JANE" / "Jane Doe"), so it is ignored. */
const nameKey = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).toSorted().join(' ')

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]))
    prev = row
  }
  return prev[b.length]
}

function checkImage(dataUrl: string): string {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/=]+$/.exec(dataUrl)
  if (!m) throw new AppError('VALIDATION', 'Only JPG, PNG and WebP images can be scanned.')
  if (dataUrl.length * 0.75 > MAX_BYTES) throw new AppError('VALIDATION', 'Each image must be 12 MB or smaller.')
  return m[1]
}

function checkImages<T>(images: T[]): T[] {
  if (!Array.isArray(images) || !images.length || images.length > MAX_IMAGES) throw new AppError('VALIDATION', 'Provide the front, and optionally the back, of one document.')
  return images
}

export class IdScanService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private db: Db,
    private docs: DocsService,
    private photos: PhotosService,
    private profiles: ProfilesService,
  ) {}

  async scan(payload: { images: string[] }): Promise<IdScanResult> {
    const images = checkImages(payload?.images)
    images.forEach(checkImage)
    const pages: { text: string; angle: number }[] = []
    for (const img of images) pages.push(await this.docs.readImage(img))
    return { ...parseIdDocument(pages.map((p) => p.text).join('\n\n')), angles: pages.map((p) => p.angle) }
  }

  /** Ranks dossiers this document may belong to, with the reasons for each. */
  async match({ fields, desc }: { fields: { key: IdFieldKey; value: string }[]; desc?: number[] }): Promise<IdMatch[]> {
    const value = (k: IdFieldKey) => String(fields?.find((f) => f.key === k)?.value ?? '').slice(0, 200)
    const number = compact(value('documentNumber'))
    const name = nameKey(value('fullName'))
    const dob = value('dob')
    const street = compact(value('street'))

    const numbers = new Set<string>()
    if (number.length >= 5) {
      for (const r of this.db.all<{ profile_id: string; value: string }>("SELECT profile_id, value FROM profile_custom_fields WHERE value_enc = 0 AND label LIKE '% number'")) {
        if (compact(r.value) === number) numbers.add(r.profile_id)
      }
    }
    const faces = new Map((desc?.length ? await this.photos.matchFace('', null, desc) : []).filter((f) => f.distance !== null).map((f) => [f.profileId, f.score]))

    const out: IdMatch[] = []
    for (const p of this.db.all<{ id: string; full_name: string; dob: string; profile_code: string; street: string | null }>('SELECT p.id, p.full_name, p.dob, p.profile_code, a.street FROM profiles p LEFT JOIN profile_addresses a ON a.profile_id = p.id WHERE p.deleted_at IS NULL')) {
      const reasons: string[] = []
      const own = nameKey(p.full_name)
      const exact = !!name && own === name
      const near = !exact && name.length >= 8 && Math.abs(own.length - name.length) <= 2 && editDistance(own, name) <= 2
      const named = exact || near
      const sameDob = !!dob && p.dob === dob
      const otherDob = !!dob && !!p.dob && p.dob !== dob
      const sameStreet = street.length >= 8 && compact(p.street ?? '') === street
      const face = faces.get(p.id) ?? 0
      let score = 0
      if (numbers.has(p.id)) reasons.push('Same document number')
      if (exact) reasons.push('Same name')
      if (near) reasons.push('Similar name')
      if (sameDob) reasons.push('Same date of birth')
      if (sameStreet && named) reasons.push('Same address')
      if (face >= 85) reasons.push('Same face')
      else if (face >= 70) reasons.push('Similar face')
      if (numbers.has(p.id)) score = 100
      else if (named && sameDob) score = exact ? 95 : 90
      else if (named && face >= 85) score = 92
      else if (sameDob && face >= 85) score = 90
      else if (exact && sameStreet) score = 90
      else if (face >= 85) score = 80
      else if (exact) score = 60
      else if (face >= 70) score = 55
      if (!score) continue
      if (otherDob) {
        reasons.push('Different date of birth')
        score = Math.min(score, numbers.has(p.id) ? 85 : 40)
      }
      out.push({ profileId: p.id, name: p.full_name, code: p.profile_code, avatar: null, score, reasons })
    }
    return out
      .toSorted((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((m) => ({ ...m, avatar: this.profiles.getAvatar(m.profileId) }))
  }

  /**
   * Writes the reviewed fields, keeps the scans as attachments and stores the
   * face as a reference. One document is saved at a time, so two quick saves of
   * the same card cannot both create a dossier.
   */
  apply(payload: IdApplyInput, actor: Actor): Promise<IdApplyResult> {
    const run = this.queue.then(() => this.save(payload, actor))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async save(payload: IdApplyInput, actor: Actor): Promise<IdApplyResult> {
    const images = checkImages(payload?.images).map((i) => ({ name: String(i.name ?? '').slice(0, 200) || 'id-document', dataUrl: String(i.dataUrl ?? ''), mime: checkImage(String(i.dataUrl ?? '')) }))
    const values = new Map<IdFieldKey, string>()
    for (const f of payload.fields ?? []) {
      const v = String(f.value ?? '').trim().slice(0, 200)
      if (!KEYS.includes(f.key) || !v) continue
      if ((f.key === 'dob' || f.key === 'issueDate' || f.key === 'expiryDate') && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError('VALIDATION', 'Dates must be YYYY-MM-DD.')
      values.set(f.key, v)
    }
    const type = payload.type in TYPE_LABEL ? payload.type : 'unknown'
    const face = payload.face && Array.isArray(payload.face.desc) && payload.face.desc.length === 128 && payload.face.desc.every(Number.isFinite) && images[payload.face.image] ? payload.face : null

    // A new dossier is only for someone who is not on file yet, whoever asks for it.
    let same: IdMatch | undefined
    if (!payload.profileId) {
      const [best] = await this.match({ fields: [...values].map(([key, value]) => ({ key, value })), desc: face?.desc })
      // Even a person said to be someone else cannot have the same document.
      if (best && best.score >= (payload.separate ? 100 : ID_SAME_PERSON)) same = best
    }

    return this.db.transaction(() => {
      const created = !payload.profileId && !same
      let profileId = String(payload.profileId ?? same?.profileId ?? '')
      let changes = 0
      if (created) {
        profileId = this.profiles.create(merge(blankInput(), values, type), actor).id
      } else {
        const before = toInput(this.profiles.get(profileId, actor, { trackView: false }))
        // Nobody compared these values with the dossier, so who the person is stays as it was.
        if (same) for (const k of ['fullName', 'dob'] as const) if (before.basic[k]) values.delete(k)
        changes = this.profiles.update(profileId, merge(before, values, type), actor).changes
      }
      const ids = images.map((i) => this.db.value<string>('SELECT id FROM attachments WHERE profile_id = ? AND blob = ? LIMIT 1', [profileId, i.dataUrl]) ?? this.profiles.addAttachment(profileId, i.name, i.mime, i.dataUrl, 'identity', actor))
      if (face) this.photos.saveDesc(profileId, face.desc, 'attachment', ids[face.image])
      if (payload.avatar && !(same && this.profiles.getAvatar(profileId))) {
        this.profiles.setAvatar(profileId, payload.avatar, actor)
        if (face) this.photos.saveDesc(profileId, face.desc, 'avatar')
      }
      const name = this.db.value<string>('SELECT full_name FROM profiles WHERE id = ?', [profileId]) ?? ''
      return { profileId, name, created, changes, matched: same?.reasons ?? null }
    })
  }
}

function merge(base: ProfileInput, v: Map<IdFieldKey, string>, type: IdDocument['type']): ProfileInput {
  const next = structuredClone(base)
  const get = (k: IdFieldKey, old: string) => v.get(k) ?? old
  next.basic.fullName = get('fullName', next.basic.fullName)
  next.basic.dob = get('dob', next.basic.dob)
  next.basic.gender = get('gender', next.basic.gender)
  next.basic.nationality = get('nationality', next.basic.nationality)
  next.address.street = get('street', next.address.street)
  next.address.postalCode = get('postalCode', next.address.postalCode)
  for (const k of ['city', 'state', 'country'] as const) {
    next.address[k] = get(k, next.address[k])
    next.basic[k] = get(k, next.basic[k])
  }
  if (v.has('country')) {
    const c = COUNTRIES.find((x) => x.name.toLowerCase() === v.get('country')!.toLowerCase())
    next.basic.countryIso2 = c?.iso2 ?? ''
    next.address.countryCode = c?.dial.replace('+', '') ?? ''
  }
  const custom = (suffix: string, key: IdFieldKey, kind: CustomField['type']) => {
    const value = v.get(key)
    if (!value) return
    const label = `${TYPE_LABEL[type]} ${suffix}`
    const existing = next.custom.fields.find((f) => f.label === label)
    // A field the user chose to encrypt stays encrypted.
    if (existing) existing.value = value
    else next.custom.fields.push({ label, value, type: kind })
  }
  custom('number', 'documentNumber', 'text')
  custom('issue date', 'issueDate', 'date')
  custom('expiry date', 'expiryDate', 'date')
  return next
}

function blankInput(): ProfileInput {
  return {
    basic: { fullName: '', username: '', dob: '', gender: '', nationality: '', country: '', countryIso2: '', state: '', city: '', preferredLanguage: '', timezone: 'UTC', profileStatus: 'Active', categoryId: null, tags: [], notes: '' },
    contact: { primaryPhone: '', secondaryPhone: '', phoneCountryCode: '', primaryEmail: '', secondaryEmail: '', altEmail: '', website: '', contactPreference: '', socialLinks: [] },
    address: { street: '', apartment: '', city: '', state: '', postalCode: '', country: '', countryCode: '' },
    account: { loginUsername: '', loginEmail: '', password: '', clearPassword: false, accountProvider: '', accountCreatedAt: '', lastLogin: '', status: 'Active', recoveryInfo: '', notes: '' },
    professional: { occupation: '', jobTitle: '', company: '', industry: '', website: '', workEmail: '', workPhone: '', notes: '' },
    custom: { fields: [], personalNotes: '', internalNotes: '', personalTags: [] },
  }
}

/** Empty password and recovery values mean "keep what is stored". */
function toInput(d: ProfileDetail): ProfileInput {
  return {
    basic: { ...d.basic, categoryId: d.basic.categoryId || null, tags: d.tags.map((t) => t.name) },
    contact: { ...d.contact },
    address: { ...d.address },
    account: { ...blankInput().account, loginUsername: d.account.loginUsername, loginEmail: d.account.loginEmail, accountProvider: d.account.accountProvider, accountCreatedAt: d.account.accountCreatedAt, lastLogin: d.account.lastLogin, status: d.account.status, notes: d.account.notes },
    professional: { ...d.professional },
    custom: { fields: d.custom.fields, personalNotes: d.custom.personalNotes, internalNotes: d.custom.internalNotes, personalTags: d.custom.personalTags },
  }
}
