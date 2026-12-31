// The printed dossier and the printed profile list, as self-contained HTML.
import { APP_VERSION } from '../../shared/constants'
import type { FieldHistoryEntry, ProfileDetail } from '../../shared/types'
import { escapeHtml as h } from '../lib/pdf'

/** Page limit of the printable version. The digital copy has none. */
export const MAX_PRINT_PAGES = 5

interface Limits {
  pictures: number
  files: number
  history: number
  fields: number
  /** Characters of one long text, such as the notes. */
  text: number
}
const EVERYTHING: Limits = { pictures: Infinity, files: Infinity, history: Infinity, fields: Infinity, text: Infinity }
/** Tried in this order until the printout fits. The last one always does. */
export const PRINT_LIMITS: Limits[] = [
  { pictures: 6, files: 20, history: 15, fields: 60, text: 3000 },
  { pictures: 3, files: 10, history: 6, fields: 30, text: 1200 },
  { pictures: 3, files: 5, history: 0, fields: 14, text: 500 },
  { pictures: 0, files: 0, history: 0, fields: 6, text: 160 },
]

const STYLE = `
*{box-sizing:border-box}
body{margin:0;font:10pt/1.45 'Segoe UI','Nirmala UI','Noto Sans',Arial,sans-serif;color:#1b1d21}
header{display:flex;gap:16pt;align-items:flex-start;border-bottom:2pt solid #a3243b;padding-bottom:12pt}
header .who{flex:1;min-width:0}
header img,.blank{width:92pt;height:112pt;object-fit:cover;border:.75pt solid #c9ccd1}
.blank{display:flex;align-items:center;justify-content:center;font-size:30pt;font-weight:600;color:#a3243b;background:#f5f1f2}
.brand{display:flex;justify-content:space-between;font-size:8pt;letter-spacing:.08em;color:#5b6068;margin-bottom:10pt}
.brand b{color:#a3243b}
h1{font-size:22pt;line-height:1.2;margin:0 0 3pt;overflow-wrap:anywhere}
.sub{color:#454a52}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:7pt 14pt;margin-top:10pt}
section{margin-top:15pt}
h2{font-size:11.5pt;color:#a3243b;margin:0 0 5pt;padding-bottom:3pt;border-bottom:.5pt solid #d9dbdf;break-after:avoid}
dl{display:grid;grid-template-columns:1fr 1fr;gap:6pt 18pt;margin:0}
dl>div,.facts>div{break-inside:avoid;min-width:0}
dl>.wide{grid-column:1/-1}
dt{font-size:8pt;color:#5b6068}
dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}
table{width:100%;border-collapse:collapse;font-size:8.5pt}
thead{display:table-header-group}
tr{break-inside:avoid}
th{text-align:left;font-weight:600;color:#454a52;border-bottom:.75pt solid #9ea3ab;padding:3pt 8pt 3pt 0}
td{vertical-align:top;border-bottom:.5pt solid #e3e5e8;padding:3.5pt 8pt 3.5pt 0;overflow-wrap:anywhere}
.full{margin-top:16pt;padding:9pt 11pt;border:.75pt solid #a3243b;break-inside:avoid}
.full b{color:#a3243b}
.full ul{margin:3pt 0 0;padding-left:14pt}
pre{font:8.5pt/1.45 inherit;font-family:inherit;white-space:pre-wrap;overflow-wrap:anywhere;margin:2pt 0 9pt}
h3{font-size:9.5pt;margin:6pt 0 0;break-after:avoid;overflow-wrap:anywhere}
a{color:#1b1d21}
.large{grid-template-columns:1fr 1fr!important}
.large img{height:210pt}
.pictures{display:grid;grid-template-columns:repeat(3,1fr);gap:10pt}
figure{margin:0;break-inside:avoid}
figure img{width:100%;height:112pt;object-fit:contain;background:#f4f5f6;border:.5pt solid #d9dbdf}
figcaption{font-size:8pt;color:#454a52;overflow-wrap:anywhere}
.note{font-size:8.5pt;color:#5b6068;margin:6pt 0 0}
`

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`
const when = (iso: string | null | undefined) => (iso ? `${iso.replace('T', ' ').slice(0, 16)} UTC` : '')
const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const isPicture = (dataUrl: string | null | undefined): dataUrl is string => /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(dataUrl ?? '')

type Row = [label: string, value: string | null | undefined, wide?: boolean]

const link = (v: string) => (/^https?:\/\/\S+$/i.test(v) ? `<a href="${h(v)}">${h(v)}</a>` : h(v))

/** Only what is filled in is printed; an empty section disappears. */
function section(title: string, rows: Row[], extra = ''): string {
  const filled = rows.filter(([, v]) => v?.trim())
  if (!filled.length && !extra) return ''
  const list = filled.map(([label, v, wide]) => `<div${wide || v!.length > 70 ? ' class="wide"' : ''}><dt>${h(label)}</dt><dd>${link(v!.trim())}</dd></div>`).join('')
  return `<section><h2>${h(title)}</h2>${list ? `<dl>${list}</dl>` : ''}${extra}</section>`
}

const table = (head: string[], rows: string[][]) =>
  `<table><thead><tr>${head.map((x) => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${h(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`

export interface DossierPdfInput {
  detail: ProfileDetail
  history: FieldHistoryEntry[]
  /** Text read from the scans, by attachment. */
  texts: { name: string; text: string }[]
  includeSensitive: boolean
  exportedBy: string
  address: string
  /** Leave out for the digital copy, which holds everything. */
  limits?: Limits
}

export function dossierHtml({ detail: d, history, texts, includeSensitive, exportedBy, address, limits }: DossierPdfInput): string {
  const max = limits ?? EVERYTHING
  const print = !!limits
  const b = d.basic
  const c = d.contact
  /** What the printout leaves out, and where in the app it is. */
  const missing: string[] = []
  const HIDDEN = 'Stored in the vault, not printed'

  const long = (label: string, text: string): Row => {
    const t = text.trim()
    if (t.length <= max.text) return [label, t, true]
    missing.push(`${label}: shortened here, the full text is in the dossier`)
    return [label, `${t.slice(0, max.text - 2).trimEnd()} …`, true]
  }
  const take = <T,>(all: T[], n: number, what: string, where: string): T[] => {
    if (all.length > n) missing.push(`${all.length - n} more ${what}: ${where}`)
    return all.slice(0, n)
  }

  const sec = (title: string, rows: Row[], extra = '') => section(title, rows.map((r) => ((r[1]?.length ?? 0) > max.text ? long(r[0], r[1]!) : r)), extra)

  const isId = (label: string) => /^(Passport|Driver licence|ID card|ID document) /.test(label)
  const custom = (fields: ProfileDetail['custom']['fields']): Row[] =>
    fields.map((f) => (f.value && f.type === 'secret' && !includeSensitive ? [f.label, HIDDEN] : [f.label, f.value]))
  const idFields = d.custom.fields.filter((f) => isId(f.label))
  const otherFields = d.custom.fields.filter((f) => !isId(f.label) && f.value.trim())

  const files = [
    ...d.attachments.filter((a) => a.category === 'identity').map((a) => ({ name: a.name, kind: 'ID document', size: a.size, at: a.createdAt, by: a.uploadedBy, dataUrl: a.dataUrl })),
    ...d.images.map((i) => ({ name: i.name, kind: 'Photo', size: i.size, at: i.createdAt, by: '', dataUrl: i.dataUrl })),
    ...d.attachments.filter((a) => a.category !== 'identity').map((a) => ({ name: a.name, kind: 'Document', size: a.size, at: a.createdAt, by: a.uploadedBy, dataUrl: a.dataUrl })),
  ]
  const pictures = files.filter((f) => isPicture(f.dataUrl))
  const shownPictures = take(pictures, max.pictures, 'pictures', 'section 08, Attachments & Media')
  const shownFiles = take(files, max.files, 'files in the list', 'section 08, Attachments & Media')
  const shownHistory = take(history, max.history, 'changes', 'section 09, Record History')
  const shownFields = take(otherFields, max.fields, 'additional fields', 'section 06, Custom Information')
  const shownLinks = take(c.socialLinks, max.fields, 'social links', 'section 02, Contact Information')
  const textCount = texts.filter((t) => t.text.trim()).length
  if (print && textCount) missing.push(`Text read from ${textCount} ${textCount === 1 ? 'scan' : 'scans'}: open the file in the dossier`)

  const place = [b.city, b.state, b.country].filter(Boolean).join(', ')
  const facts = ([['Date of birth', b.dob], ['Nationality', b.nationality], ['Phone', c.primaryPhone], ['Email', c.primaryEmail], ['Category', b.categoryName], ['Status', b.profileStatus]] as Row[]).filter(([, v]) => v)

  const body = `
<div class="brand"><span><b>ZEUS VAULT</b> &nbsp;Profile dossier, ${print ? 'printable summary' : 'digital copy'}</span><span>${d.isDemo ? 'Fictional demonstration record' : 'Confidential'}</span></div>
<header>
  ${isPicture(d.avatar) ? `<img src="${d.avatar}" alt="Photo of ${h(b.fullName)}">` : `<div class="blank">${h([...b.fullName.trim()][0]?.toUpperCase() ?? '?')}</div>`}
  <div class="who">
    <h1>${h(b.fullName)}</h1>
    <div class="sub">${h([d.profileCode, place, d.status === 'archived' ? 'Archived' : ''].filter(Boolean).join('  ·  '))}</div>
    <div class="facts">${facts.map(([l, v]) => `<div><dt>${h(l)}</dt><dd>${h(clip(v!, 80))}</dd></div>`).join('')}</div>
  </div>
</header>
${sec('Personal information', [['Full name', b.fullName], ['Username', b.username], ['Date of birth', b.dob], ['Gender', b.gender], ['Nationality', b.nationality], ['Country', b.country], ['State', b.state], ['City', b.city], ['Preferred language', b.preferredLanguage], ['Time zone', b.timezone], long('Tags', d.tags.map((t) => t.name).join(', '))])}
${sec('Identity documents', custom(take(idFields, max.fields, 'identity document fields', 'section 06, Custom Information')))}
${sec('Contact', [['Primary phone', [c.phoneCountryCode && !c.primaryPhone.startsWith('+') ? c.phoneCountryCode : '', c.primaryPhone].filter(Boolean).join(' ')], ['Secondary phone', c.secondaryPhone], ['Primary email', c.primaryEmail], ['Secondary email', c.secondaryEmail], ['Alternative email', c.altEmail], ['Website', c.website], ['Preferred contact', c.contactPreference], ...shownLinks.map((l): Row => [l.label || 'Social link', l.url])])}
${sec('Address', [['Full address', address, true], ...(print ? [] : ([['Street', d.address.street], ['Apartment', d.address.apartment], ['City', d.address.city], ['State', d.address.state], ['Postal code', d.address.postalCode], ['Country', d.address.country]] as Row[]))])}
${sec('Work', [['Occupation', d.professional.occupation], ['Job title', d.professional.jobTitle], ['Company', d.professional.company], ['Industry', d.professional.industry], ['Website', d.professional.website], ['Work email', d.professional.workEmail], ['Work phone', d.professional.workPhone], long('Work notes', d.professional.notes)])}
${sec('Account', [['Login username', d.account.loginUsername], ['Login email', d.account.loginEmail], ['Provider', d.account.accountProvider], ['Status', d.account.loginUsername || d.account.loginEmail || d.account.hasPassword ? d.account.status : ''], ['Account created', d.account.accountCreatedAt], ['Last login', d.account.lastLogin], ['Password', d.account.hasPassword ? (includeSensitive ? d.account.password : HIDDEN) : ''], ['Recovery information', d.account.recoveryInfo ? (includeSensitive ? d.account.recoveryInfo : HIDDEN) : ''], long('Account notes', d.account.notes)])}
${sec('Additional fields', [...custom(shownFields), long('Personal tags', d.custom.personalTags.join(', '))])}
${sec('Notes', [long('Profile notes', b.notes), long('Personal notes', d.custom.personalNotes), long('Internal notes', d.custom.internalNotes)])}
${shownPictures.length || shownFiles.length ? sec(`Photos and documents (${files.length})`, [], `${shownPictures.length ? `<div class="pictures${print ? '' : ' large'}">${shownPictures.map((f) => `<figure><img src="${f.dataUrl}" alt="${h(f.name)}"><figcaption>${h(f.name)}</figcaption></figure>`).join('')}</div><br>` : ''}${shownFiles.length ? table(['File', 'Type', 'Size', 'Added'], shownFiles.map((f) => [f.name, f.kind, size(f.size), [when(f.at), f.by].filter(Boolean).join(' by ')])) : ''}`) : ''}
${!print && textCount ? sec('Text read from scans', [], texts.filter((t) => t.text.trim()).map((t) => `<h3>${h(t.name)}</h3><pre>${h(t.text.trim())}</pre>`).join('')) : ''}
${shownHistory.length ? sec('Change history', [], table(['When', 'Field', 'Before', 'After', 'By'], shownHistory.map((e) => [when(e.createdAt), e.fieldLabel, clip(e.oldValue, max.text), clip(e.newValue, max.text), e.actorUsername]))) : ''}
${sec('Record details', [['Created', `${when(d.audit.createdAt)} by ${d.audit.createdBy}`], ['Last updated', `${when(d.audit.updatedAt)}${d.audit.updatedBy ? ` by ${d.audit.updatedBy}` : ''}`], ['Archived', d.audit.archivedAt ? `${when(d.audit.archivedAt)}${d.audit.archivedBy ? ` by ${d.audit.archivedBy}` : ''}` : ''], ['Record version', String(d.audit.version)], ['Views', d.audit.viewCount ? String(d.audit.viewCount) : ''], ['Exported', `${when(new Date().toISOString())} by ${exportedBy}, Zeus Vault ${APP_VERSION}`]])}`

  const code = h(d.profileCode)
  const closing = print
    ? `<div class="full"><b>${missing.length ? 'This is a summary. The full record is in Zeus Vault.' : 'The original record is in Zeus Vault.'}</b><br>Open the app, type <b>${code}</b> in the search bar and open the dossier.${missing.length ? ` For one complete file, choose <b>Dossier PDF, Digital copy</b>.<br><br>Not printed here:<ul>${missing.map((m) => `<li>${h(m)}</li>`).join('')}</ul>` : ''}</div>`
    : `<p class="note">This digital copy holds every filled field of ${code}.${history.length >= 500 ? ' The change history shows the latest 500 changes.' : ''} Files that are not pictures are listed by name; the originals are in the dossier in Zeus Vault.</p>`
  return page(`Dossier ${d.profileCode} - ${b.fullName}`, `${body}${closing}<p class="note">Fields without a value are left out.${includeSensitive ? ' This file contains passwords in readable form.' : ''}</p>`)
}

const clip = (v: string | null, n: number) => (v && v.length > Math.min(n, 400) && Number.isFinite(n) ? `${v.slice(0, Math.min(n, 400))} …` : v ?? '')

const LIST: [string, string][] = [['ID', 'profileCode'], ['Name', 'fullName'], ['Date of birth', 'dob'], ['Country', 'country'], ['City', 'city'], ['Email', 'primaryEmail'], ['Phone', 'primaryPhone'], ['Category', 'category']]

export function listHtml(rows: Record<string, string>[], includeSensitive: boolean, exportedBy: string): string {
  const columns: [string, string][] = includeSensitive ? [...LIST, ['Password', 'password']] : LIST
  return page('Zeus Vault profile list', `
<div class="brand"><span><b>ZEUS VAULT</b> &nbsp;Profile list</span><span>${includeSensitive ? 'Confidential, contains passwords' : 'Confidential'}</span></div>
<h1>Profile list</h1>
<div class="sub">${rows.length} ${rows.length === 1 ? 'profile' : 'profiles'}, exported ${h(when(new Date().toISOString()))} by ${h(exportedBy)}</div>
<section>${table(columns.map(([l]) => l), rows.map((r) => columns.map(([, k]) => r[k] ?? '')))}</section>`)
}
