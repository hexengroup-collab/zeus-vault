import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import type { Db } from '../db/sqlite'
import type {
  Actor,
} from './audit'
import type { AuditService } from './audit'
import type { ProfilesService } from './profiles'
import type { SettingsService } from './settings'
import { AppError } from '../lib/errors'
import { presetDir, ensureWritableDir } from '../lib/vision'
import { FIELD_ALIASES } from '../nlp/engine'
import type { DossierPdfMode, ImportPreview, ImportResult, ProfileDetail, ProfileInput, ProfileListItem } from '../../shared/types'
import { fullAddress } from './profiles'
import { htmlToPdf, pageCount, type HtmlToPdf } from '../lib/pdf'
import { dossierHtml, listHtml, MAX_PRINT_PAGES, PRINT_LIMITS } from './dossierpdf'

export type ExportFormat = 'csv' | 'json' | 'xlsx' | 'pdf'

interface FlatRow {
  [key: string]: string
}

const EXPORT_COLUMNS: { header: string; key: string }[] = [
  { header: 'Profile ID', key: 'profileCode' },
  { header: 'Full Name', key: 'fullName' },
  { header: 'Username', key: 'username' },
  { header: 'Date of Birth', key: 'dob' },
  { header: 'Gender', key: 'gender' },
  { header: 'Nationality', key: 'nationality' },
  { header: 'Country', key: 'country' },
  { header: 'Country Code', key: 'countryIso2' },
  { header: 'State / Province', key: 'state' },
  { header: 'City', key: 'city' },
  { header: 'Preferred Language', key: 'preferredLanguage' },
  { header: 'Timezone', key: 'timezone' },
  { header: 'Category', key: 'category' },
  { header: 'Tags', key: 'tags' },
  { header: 'Primary Phone', key: 'primaryPhone' },
  { header: 'Secondary Phone', key: 'secondaryPhone' },
  { header: 'Primary Email', key: 'primaryEmail' },
  { header: 'Secondary Email', key: 'secondaryEmail' },
  { header: 'Website', key: 'website' },
  { header: 'Street Address', key: 'street' },
  { header: 'Apartment', key: 'apartment' },
  { header: 'Address City', key: 'addressCity' },
  { header: 'Address State', key: 'addressState' },
  { header: 'Postal Code', key: 'postalCode' },
  { header: 'Address Country', key: 'addressCountry' },
  { header: 'Full Address', key: 'fullAddress' },
  { header: 'Occupation', key: 'occupation' },
  { header: 'Company', key: 'company' },
  { header: 'Industry', key: 'industry' },
  { header: 'Login Username', key: 'loginUsername' },
  { header: 'Login Email', key: 'loginEmail' },
  { header: 'Account Provider', key: 'accountProvider' },
  { header: 'Account Status', key: 'accountStatus' },
  { header: 'Created By', key: 'createdBy' },
  { header: 'Created At', key: 'createdAt' },
  { header: 'Updated At', key: 'updatedAt' },
  { header: 'Notes', key: 'notes' },
]

function flatten(d: ProfileDetail, includeSensitive: boolean): FlatRow {
  const row: FlatRow = {
    profileCode: d.profileCode,
    fullName: d.basic.fullName,
    username: d.basic.username,
    dob: d.basic.dob,
    gender: d.basic.gender,
    nationality: d.basic.nationality,
    country: d.basic.country,
    countryIso2: d.basic.countryIso2,
    state: d.basic.state,
    city: d.basic.city,
    preferredLanguage: d.basic.preferredLanguage,
    timezone: d.basic.timezone,
    category: d.tags.length ? d.tags.map((t) => t.name).join(', ') : d.basic.categoryId ? '' : '',
    tags: d.tags.map((t) => t.name).join(', '),
    primaryPhone: d.contact.primaryPhone,
    secondaryPhone: d.contact.secondaryPhone,
    primaryEmail: d.contact.primaryEmail,
    secondaryEmail: d.contact.secondaryEmail,
    website: d.contact.website,
    street: d.address.street,
    apartment: d.address.apartment,
    addressCity: d.address.city,
    addressState: d.address.state,
    postalCode: d.address.postalCode,
    addressCountry: d.address.country,
    fullAddress: fullAddress(d),
    occupation: d.professional.occupation,
    company: d.professional.company,
    industry: d.professional.industry,
    loginUsername: d.account.loginUsername,
    loginEmail: d.account.loginEmail,
    accountProvider: d.account.accountProvider,
    accountStatus: d.account.status,
    createdBy: d.audit.createdBy,
    createdAt: d.audit.createdAt,
    updatedAt: d.audit.updatedAt,
    notes: d.basic.notes,
  }
  if (includeSensitive) row.password = d.account.password
  return row
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

function toCsv(rows: FlatRow[], columns: { header: string; key: string }[]): string {
  const head = columns.map((c) => csvEscape(c.header)).join(',')
  const body = rows.map((r) => columns.map((c) => csvEscape(String(r[c.key] ?? ''))).join(','))
  return [head, ...body].join('\r\n')
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let field = ''
  let row: string[] = []
  let inQuotes = false
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === ',') {
      row.push(field)
      field = ''
      i += 1
      continue
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(field)
      field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
      i += 1
      continue
    }
    field += ch
    i += 1
  }
  row.push(field)
  if (row.length > 1 || row[0] !== '') rows.push(row)
  return rows
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function suggestMapping(columns: string[]): Record<string, string> {
  const aliasIndex = new Map<string, string>()
  for (const def of FIELD_ALIASES) {
    for (const alias of def.aliases) {
      aliasIndex.set(normalizeHeader(alias), def.key)
    }
  }
  const direct: Record<string, string> = {
    profileid: 'profileCode', profilecode: 'profileCode', id: 'profileCode',
    fullname: 'fullName', firstname: 'fullName', name: 'fullName', displayname: 'fullName',
    birthdate: 'dob', dob: 'dob', dateofbirth: 'dob', gender: 'gender', sex: 'gender',
    nationality: 'nationality', country: 'country', countrycode: 'countryIso2', iso2: 'countryIso2',
    state: 'state', province: 'state', region: 'state', city: 'city', town: 'city',
    preferredlanguage: 'preferredLanguage', language: 'preferredLanguage', timezone: 'timezone', tz: 'timezone',
    category: 'category', type: 'category', tags: 'tags', notes: 'notes',
    phone: 'primaryPhone', phonenumber: 'primaryPhone', mobile: 'primaryPhone', cell: 'primaryPhone', telephone: 'primaryPhone',
    secondaryphone: 'secondaryPhone', altphone: 'secondaryPhone',
    email: 'primaryEmail', emailaddress: 'primaryEmail', mail: 'primaryEmail', primaryemail: 'primaryEmail',
    secondaryemail: 'secondaryEmail', alternateemail: 'secondaryEmail', altemail: 'secondaryEmail',
    website: 'website', url: 'website', site: 'website',
    street: 'street', streetaddress: 'street', address: 'street', apartment: 'apartment', apt: 'apartment', suite: 'apartment',
    addresscity: 'addressCity', addressstate: 'addressState', postalcode: 'postalCode', zip: 'postalCode', zipcode: 'postalCode', postcode: 'postalCode',
    addresscountry: 'addressCountry', occupation: 'occupation', jobtitle: 'jobTitle', title: 'jobTitle',
    company: 'company', employer: 'company', industry: 'industry', sector: 'industry',
    loginusername: 'loginUsername', loginemail: 'loginEmail', accountprovider: 'accountProvider', accountstatus: 'accountStatus',
    login: 'loginUsername', username: 'username', user: 'username', handle: 'username',
    createdby: 'createdBy', createdat: 'createdAt', updatedat: 'updatedAt',
  }
  const mapping: Record<string, string> = {}
  for (const col of columns) {
    const norm = normalizeHeader(col)
    const hit = direct[norm] ?? aliasIndex.get(norm)
    if (hit) mapping[col] = hit
  }
  return mapping
}

export class TransferService {
  constructor(
    private db: Db,
    private profiles: ProfilesService,
    private audit: AuditService,
    private settings: SettingsService,
    private fieldKey: Buffer,
    private exportsDir: string,
    private toPdf: HtmlToPdf = htmlToPdf,
  ) {}

  // ---------- export ----------

  private exportRows(list: ProfileListItem[], includeSensitive: boolean, actor: Actor, categoryNames: Map<string, string>): FlatRow[] {
    const rows: FlatRow[] = []
    for (const item of list) {
      const d = this.profiles.get(item.id, actor, { trackView: false })
      const row = flatten(d, includeSensitive)
      row.category = categoryNames.get(d.basic.categoryId) ?? ''
      rows.push(row)
    }
    return rows
  }

  async exportProfiles(opts: { ids?: string[]; filters?: import('../../shared/types').ProfileFilters; format: ExportFormat; includeSensitive: boolean; categoryNames: Map<string, string>; targetPath?: string }, actor: Actor): Promise<{ filePath: string; count: number }> {
    const s = this.settings.get()
    if (opts.includeSensitive && !s.exportSensitiveDefault) {
      // explicit user action - allowed, but audited
    }
    let list: ProfileListItem[]
    if (opts.ids?.length) {
      list = opts.ids.map((id) => {
        const d = this.profiles.get(id, actor, { trackView: false })
        return {
          id: d.id, profileCode: d.profileCode, fullName: d.basic.fullName, username: d.basic.username,
          country: d.basic.country, countryIso2: d.basic.countryIso2, city: d.basic.city, state: d.basic.state,
          phone: d.contact.primaryPhone, email: d.contact.primaryEmail, categoryId: d.basic.categoryId,
          categoryName: '', categoryColor: '', avatar: d.avatar, gender: d.basic.gender, status: d.status, dob: d.basic.dob,
          isDemo: d.isDemo, isFavorite: d.isFavorite, createdByUsername: d.audit.createdBy, createdAt: d.audit.createdAt,
          updatedByUsername: d.audit.updatedBy, updatedAt: d.audit.updatedAt, viewCount: d.audit.viewCount, lastViewedAt: d.audit.lastViewedAt,
        } as ProfileListItem
      })
    } else {
      list = this.profiles.listAllForExport({ ...opts.filters, view: opts.filters?.view ?? 'all-status' }, actor.id ?? '')
    }

    const columns = opts.includeSensitive ? [...EXPORT_COLUMNS, { header: 'Password', key: 'password' }] : EXPORT_COLUMNS
    const rows = this.exportRows(list, opts.includeSensitive, actor, opts.categoryNames)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const dir = s.exportFolderPreset && s.exportFolderPreset !== 'vault' && s.exportFolderPreset !== 'custom' ? ensureWritableDir(presetDir(s.exportFolderPreset, this.exportsDir, this.exportsDir, 'exports')) : this.exportsDir
    const base = opts.targetPath ?? path.join(dir, `zeus-vault-export-${stamp}`)
    const wantFile = (ext: string) => (base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`)

    let filePath: string
    if (opts.format === 'csv') {
      filePath = wantFile('csv')
      fs.writeFileSync(filePath, toCsv(rows, columns), 'utf8')
    } else if (opts.format === 'json') {
      filePath = wantFile('json')
      fs.writeFileSync(filePath, JSON.stringify({ app: 'Zeus Vault', exportedAt: new Date().toISOString(), includeSensitive: opts.includeSensitive, count: rows.length, profiles: rows }, null, 2), 'utf8')
    } else if (opts.format === 'xlsx') {
      filePath = wantFile('xlsx')
      const wb = new ExcelJS.Workbook()
      wb.creator = 'Zeus Vault'
      const sheet = wb.addWorksheet('Profiles')
      sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: Math.min(42, Math.max(16, c.header.length + 6)) }))
      const headerRow = sheet.getRow(1)
      headerRow.font = { bold: true, color: { argb: 'FFF2F2F0' } }
      headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF15181D' } }
      for (const row of rows) sheet.addRow(row)
      sheet.views = [{ state: 'frozen', ySplit: 1 }]
      await wb.xlsx.writeFile(filePath)
    } else {
      filePath = wantFile('pdf')
      fs.writeFileSync(filePath, await this.toPdf(listHtml(rows, opts.includeSensitive, actor.username), { footer: 'Zeus Vault profile list', landscape: true }))
    }

    this.audit.record(actor, {
      eventType: 'EXPORT_COMPLETED',
      targetType: 'system',
      detail: `Exported ${rows.length} profile(s) to ${path.basename(filePath)}${opts.includeSensitive ? ' (incl. credentials)' : ''}`,
    })
    return { filePath, count: rows.length }
  }

  async exportDossierPdf(profileId: string, opts: { includeSensitive?: boolean; mode?: DossierPdfMode; targetPath?: string }, actor: Actor): Promise<{ filePath: string; pages: number }> {
    const { targetPath, includeSensitive = false } = opts
    const mode: DossierPdfMode = opts.mode === 'digital' ? 'digital' : 'print'
    const d = this.profiles.get(profileId, actor, { trackView: false })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const s = this.settings.get()
    const dir = s.exportFolderPreset && s.exportFolderPreset !== 'vault' && s.exportFolderPreset !== 'custom' ? ensureWritableDir(presetDir(s.exportFolderPreset, this.exportsDir, this.exportsDir, 'exports')) : this.exportsDir
    const filePath = targetPath && targetPath.toLowerCase().endsWith('.pdf')
      ? targetPath
      : path.join(dir, `dossier-${d.profileCode}-${stamp}.pdf`)
    const input = {
      detail: mode === 'print' ? await withSmallPictures(d) : d,
      history: this.profiles.fieldHistory(profileId),
      texts: this.db.all<{ name: string; text: string }>(`SELECT a.name, t.text FROM document_text t JOIN attachments a ON a.id = t.attachment_id WHERE t.profile_id = ? AND t.status = 'done' ORDER BY a.created_at DESC`, [profileId]),
      includeSensitive,
      exportedBy: actor.username,
      address: fullAddress(d),
    }
    const footer = { footer: `Zeus Vault dossier ${d.profileCode}` }
    let pdf: Uint8Array
    if (mode === 'digital') pdf = await this.toPdf(dossierHtml(input), footer)
    else {
      let step = 0
      do pdf = await this.toPdf(dossierHtml({ ...input, limits: PRINT_LIMITS[step++] }), footer)
      while (pageCount(pdf) > MAX_PRINT_PAGES && step < PRINT_LIMITS.length)
    }
    fs.writeFileSync(filePath, pdf)
    this.audit.record(actor, {
      eventType: 'PROFILE_EXPORTED',
      targetType: 'profile',
      targetId: d.id,
      targetLabel: d.basic.fullName,
      detail: `Dossier PDF exported (${mode === 'digital' ? 'digital copy' : 'printable'})${includeSensitive ? ' (incl. credentials)' : ''}`,
    })
    return { filePath, pages: pageCount(pdf) }
  }

  // ---------- import ----------

  async previewImport(filePath: string): Promise<ImportPreview> {
    const ext = path.extname(filePath).toLowerCase()
    const fileName = path.basename(filePath)
    if (ext === '.csv') {
      const rows = parseCsv(fs.readFileSync(filePath, 'utf8'))
      if (!rows.length) throw new AppError('VALIDATION', 'The CSV file is empty.')
      const columns = rows[0].map((h) => h.trim())
      const data = rows.slice(1, 6).map((r) => rowToObject(columns, r))
      return { fileName, kind: 'csv', columns, rows: data, totalRows: rows.length - 1, suggestedMapping: suggestMapping(columns) }
    }
    if (ext === '.json') {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
      const arr = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { profiles?: unknown[] }).profiles) ? (parsed as { profiles: unknown[] }).profiles : null
      if (!arr) throw new AppError('VALIDATION', 'JSON must be an array of objects or { "profiles": [...] }.')
      const objects = arr.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
      const columns = [...new Set(objects.flatMap((o) => Object.keys(o)))]
      return { fileName, kind: 'json', columns, rows: objects.slice(0, 5), totalRows: objects.length, suggestedMapping: suggestMapping(columns) }
    }
    if (ext === '.xlsx' || ext === '.xlsm') {
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.readFile(filePath)
      const sheet = wb.worksheets[0]
      if (!sheet) throw new AppError('VALIDATION', 'No worksheet found in the workbook.')
      const columns: string[] = []
      const data: Record<string, unknown>[] = []
      sheet.getRow(1).eachCell((cell, col) => {
        columns[col - 1] = String(cell.value ?? `Column ${col}`).trim()
      })
      for (let r = 2; r <= Math.min(sheet.rowCount, 6); r++) {
        const row = sheet.getRow(r)
        const obj: Record<string, unknown> = {}
        columns.forEach((c, i) => {
          obj[c] = cellText(row.getCell(i + 1).value)
        })
        data.push(obj)
      }
      const totalRows = Math.max(0, sheet.rowCount - 1)
      return { fileName, kind: 'xlsx', columns, rows: data, totalRows, suggestedMapping: suggestMapping(columns) }
    }
    throw new AppError('VALIDATION', 'Unsupported file type. Use CSV, JSON or XLSX.')
  }

  async executeImport(filePath: string, mapping: Record<string, string>, actor: Actor): Promise<ImportResult> {
    const preview = await this.previewImport(filePath)
    const allRows = await readAllImportRows(filePath, preview.kind)
    const result: ImportResult = { imported: 0, skipped: 0, duplicates: 0, errors: [] }
    let rowIndex = 0
    for (const raw of allRows) {
      rowIndex += 1
      const get = (field: string): string => {
        for (const [header, mapped] of Object.entries(mapping)) {
          if (mapped === field) {
            const v = raw[header]
            if (v === undefined || v === null) return ''
            return String(v).trim()
          }
        }
        return ''
      }
      const input = rowToProfileInput(get)
      if (!input.basic.fullName || input.basic.fullName.length < 2) {
        result.errors.push({ row: rowIndex + 1, message: 'Full name missing - row skipped.' })
        result.skipped += 1
        continue
      }
      const email = input.contact.primaryEmail.toLowerCase()
      const username = input.basic.username.toLowerCase()
      const dup = this.db.value<number>(
        `SELECT COUNT(*) FROM profiles p LEFT JOIN profile_contacts pc ON pc.profile_id = p.id
         WHERE p.deleted_at IS NULL AND ((? <> '' AND lower(pc.primary_email) = ?) OR (? <> '' AND lower(p.username) = ?))`,
        [email, email, username, username],
      )
      if (dup) {
        result.duplicates += 1
        continue
      }
      try {
        this.profiles.create(input, { id: actor.id, username: actor.username })
        result.imported += 1
      } catch (e) {
        result.errors.push({ row: rowIndex + 1, message: e instanceof Error ? e.message : 'Unknown error' })
        result.skipped += 1
      }
    }
    this.audit.record(actor, {
      eventType: 'IMPORT_COMPLETED',
      targetType: 'system',
      detail: `Imported ${result.imported} profile(s) from ${preview.fileName} (${result.duplicates} duplicates, ${result.skipped} skipped)`,
    })
    return result
  }
}

/** Printed pictures are a few centimetres wide; camera originals would only make the file heavy. */
async function withSmallPictures(d: ProfileDetail): Promise<ProfileDetail> {
  const shrink = async <T extends { dataUrl: string }>(list: T[]): Promise<T[]> => {
    const out: T[] = []
    for (const item of list) {
      let dataUrl = item.dataUrl
      if (dataUrl.length > 200_000 && /^data:image\/(png|jpeg|webp);base64,/.test(dataUrl)) {
        try {
          const small = await sharp(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 82 }).toBuffer()
          dataUrl = `data:image/jpeg;base64,${small.toString('base64')}`
        } catch {
          /* keep the original */
        }
      }
      out.push({ ...item, dataUrl })
    }
    return out
  }
  return { ...d, images: await shrink(d.images), attachments: await shrink(d.attachments) }
}

function rowToObject(columns: string[], values: string[]): Record<string, unknown> {
  const obj: Record<string, unknown> = {}
  columns.forEach((c, i) => {
    obj[c] = values[i] ?? ''
  })
  return obj
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text ?? '')
  if (typeof v === 'object' && 'result' in v) return String((v as { result: unknown }).result ?? '')
  if (typeof v === 'object' && 'richText' in v) return ((v as { richText: { text: string }[] }).richText ?? []).map((t) => t.text).join('')
  return String(v)
}

async function readAllImportRows(filePath: string, kind: 'csv' | 'json' | 'xlsx'): Promise<Record<string, unknown>[]> {
  if (kind === 'csv') {
    const rows = parseCsv(fs.readFileSync(filePath, 'utf8'))
    if (!rows.length) return []
    const columns = rows[0].map((h) => h.trim())
    return rows.slice(1).map((r) => rowToObject(columns, r))
  }
  if (kind === 'json') {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    const arr = Array.isArray(parsed) ? parsed : (parsed as { profiles?: unknown[] }).profiles ?? []
    return arr.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
  }
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)
  const sheet = wb.worksheets[0]
  const columns: string[] = []
  sheet.getRow(1).eachCell((cell, col) => {
    columns[col - 1] = String(cell.value ?? `Column ${col}`).trim()
  })
  const out: Record<string, unknown>[] = []
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r)
    const obj: Record<string, unknown> = {}
    let empty = true
    columns.forEach((c, i) => {
      const v = cellText(row.getCell(i + 1).value)
      if (v) empty = false
      obj[c] = v
    })
    if (!empty) out.push(obj)
  }
  return out
}

function rowToProfileInput(get: (field: string) => string): ProfileInput {
  const g = (f: string) => get(f)
  const fullAddressValue = g('fullAddress')
  return {
    basic: {
      fullName: g('fullName'), username: g('username'), dob: normalizeDob(g('dob')), gender: g('gender'),
      nationality: g('nationality'), country: g('country'), countryIso2: g('countryIso2').toUpperCase(),
      state: g('state'), city: g('city'), preferredLanguage: g('preferredLanguage'), timezone: g('timezone'),
      profileStatus: 'Active', categoryId: null, tags: splitTags(g('tags')), notes: g('notes'),
    },
    contact: {
      primaryPhone: g('primaryPhone'), secondaryPhone: g('secondaryPhone'), phoneCountryCode: '',
      primaryEmail: g('primaryEmail'), secondaryEmail: g('secondaryEmail'), altEmail: '', website: g('website'),
      contactPreference: '', socialLinks: [],
    },
    address: {
      street: g('street'), apartment: g('apartment'), city: g('addressCity') || g('city'), state: g('addressState') || g('state'),
      postalCode: g('postalCode'), country: g('addressCountry') || g('country'), countryCode: '',
    },
    account: {
      loginUsername: g('loginUsername'), loginEmail: g('loginEmail'), password: '', clearPassword: false,
      accountProvider: g('accountProvider'), accountCreatedAt: '', lastLogin: '', status: g('accountStatus') || 'Active',
      recoveryInfo: '', notes: fullAddressValue ? `Imported with full address: ${fullAddressValue}` : '',
    },
    professional: {
      occupation: g('occupation'), jobTitle: g('jobTitle'), company: g('company'), industry: g('industry'),
      website: '', workEmail: '', workPhone: '', notes: '',
    },
    custom: { fields: [], personalNotes: '', internalNotes: 'Imported via Zeus Vault import wizard.', personalTags: [] },
  }
}

function splitTags(v: string): string[] {
  return v.split(/[,;|]/).map((t) => t.trim()).filter(Boolean).slice(0, 30)
}

function normalizeDob(v: string): string {
  const t = v.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}
