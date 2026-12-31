// Reads identity documents from OCR text. Two sources, in order of trust:
//  1. the machine-readable zone (MRZ, ICAO 9303), protected by check digits;
//  2. printed labels ("Date of birth", "Surname", "Address", ...).
// Deterministic and offline, like the rest of the NLP layer.
import { COUNTRIES } from '../../shared/countries'
import type { IdDocument, IdField, IdFieldKey } from '../../shared/types'

const LABELS: Record<IdFieldKey, string> = {
  fullName: 'Full name', dob: 'Date of birth', gender: 'Sex', nationality: 'Nationality', documentNumber: 'Document number',
  issueDate: 'Issue date', expiryDate: 'Expiry date', street: 'Address', city: 'City', state: 'State', postalCode: 'Postal code', country: 'Country',
}

// ---------------- MRZ ----------------

const charValue = (c: string) => (c === '<' ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55)
export function mrzCheck(s: string): number {
  const w = [7, 3, 1]
  let sum = 0
  for (let i = 0; i < s.length; i++) sum += charValue(s[i]) * w[i % 3]
  return sum % 10
}
const DIGIT_FIX: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8' }
const digits = (s: string) => s.replace(/[OQDILZSGB]/g, (c) => DIGIT_FIX[c])
const letters = (s: string) => s.replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B')

function mrzDate(yymmdd: string, kind: 'birth' | 'expiry'): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null
  const yy = Number(yymmdd.slice(0, 2))
  const nowYy = new Date().getUTCFullYear() % 100
  const century = kind === 'expiry' ? (yy > nowYy + 50 ? 1900 : 2000) : yy > nowYy ? 1900 : 2000
  return isoDate(century + yy, Number(yymmdd.slice(2, 4)), Number(yymmdd.slice(4, 6)))
}

const tidyName = (s: string) =>
  s.replace(/</g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase())

function countryByIso3(code: string): string | null {
  const c = letters(code).replace(/</g, '')
  if (c === 'D') return 'Germany'
  return COUNTRIES.find((x) => x.iso3 === c)?.name ?? null
}

interface Mrz { type: string; surname: string; given: string; number: string; nationality: string; issuer: string; dob: string | null; sex: string; expiry: string | null; valid: boolean }

export function parseMrz(text: string): Mrz | null {
  const lines = text
    .toUpperCase()
    .split(/\r?\n/)
    .map((l) => l.replace(/[«‹(]/g, '<').replace(/\s+/g, '').replace(/[^A-Z0-9<]/g, ''))
    .filter((l) => l.length >= 26 && (l.includes('<') || /\d{6}/.test(l)))
  const fit = (l: string, n: number) => (Math.abs(l.length - n) <= 4 ? l.padEnd(n, '<').slice(0, n) : null)

  const finish = (type: string, issuer: string, names: string, number: string, nc: string, nat: string, birth: string, bc: string, sex: string, exp: string, ec: string): Mrz | null => {
    const b = digits(birth)
    const e = digits(exp)
    const birthOk = String(mrzCheck(b)) === digits(bc)
    const expiryOk = String(mrzCheck(e)) === digits(ec)
    const numberOk = String(mrzCheck(number)) === digits(nc)
    // Two independent check digits have to agree before the zone is believed at all.
    if (Number(birthOk) + Number(expiryOk) + Number(numberOk) < 2) return null
    // Long filler runs are often misread as K, C or L: cut the names at the first run.
    const [surname = '', rest = ''] = names.replace(/<{3,}.*$/, '').split('<<')
    return {
      type, issuer, nationality: nat, number: number.replace(/</g, ''), sex,
      surname: letters(surname), given: letters(rest).replace(/<[KCLSE<]+$/, ''),
      dob: birthOk ? mrzDate(b, 'birth') : null, expiry: expiryOk ? mrzDate(e, 'expiry') : null, valid: birthOk && expiryOk && numberOk,
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const [a, b, c] = [lines[i], lines[i + 1], lines[i + 2]]
    if (!b || !/^[PIAC]/.test(a)) continue
    for (const n of [44, 36]) {
      const l1 = fit(a, n)
      const l2 = fit(b, n)
      if (!l1 || !l2 || (n === 44 && l1[0] !== 'P')) continue
      const r = finish(l1[0], l1.slice(2, 5), l1.slice(5), l2.slice(0, 9), l2[9], l2.slice(10, 13), l2.slice(13, 19), l2[19], l2[20], l2.slice(21, 27), l2[27])
      if (r) return r
    }
    const [t1, t2, t3] = [fit(a, 30), fit(b, 30), c ? fit(c, 30) : null]
    if (t1 && t2 && t3) {
      const r = finish(t1[0], t1.slice(2, 5), t3, t1.slice(5, 14), t1[14], t2.slice(15, 18), t2.slice(0, 6), t2[6], t2[7], t2.slice(8, 14), t2[14])
      if (r) return r
    }
  }
  return null
}

// ---------------- printed labels ----------------

function isoDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d))
  if (y < 1900 || y > 2100 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null
  return t.toISOString().slice(0, 10)
}
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DATE = /\b(?:(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})|(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})|(\d{1,2})[-/. ]?([A-Z]{3})[A-Z]*[-/., ]*(\d{4})|([A-Z]{3})[A-Z]*[ .]+(\d{1,2}),? +(\d{4}))\b/gi

function findDates(s: string, monthFirst: boolean): { value: string; sure: boolean }[] {
  const out: { value: string; sure: boolean }[] = []
  for (const m of s.matchAll(DATE)) {
    let iso: string | null = null
    let sure = true
    if (m[1]) iso = isoDate(+m[1], +m[2], +m[3])
    else if (m[6]) {
      const [a, b] = [+m[4], +m[5]]
      sure = a > 12 || b > 12 || a === b
      const mf = a > 12 ? false : b > 12 ? true : monthFirst
      iso = mf ? isoDate(+m[6], a, b) : isoDate(+m[6], b, a)
    } else if (m[8]) iso = isoDate(+m[9], MONTHS.indexOf(m[8].toUpperCase()) + 1, +m[7])
    else if (m[10]) iso = isoDate(+m[12], MONTHS.indexOf(m[10].toUpperCase()) + 1, +m[11])
    if (iso) out.push({ value: iso, sure })
  }
  return out
}

type LabelKey = IdFieldKey | 'surname' | 'given' | 'other'
// Longer phrases first: "Date of birth" must win over "Birth".
const LABEL_PATTERNS: [LabelKey, string][] = [
  ['other', `(?:father|mother|spouse|husband|guardian)(?:'?s)?(?: name)?|place of birth|birth ?place|blood (?:group|type)|issuing (?:authority|country)|place of issue|authority|signature|height|weight|eyes|hair|class|religion|marital status`],
  ['dob', `date of birth|birth date|born on|d\\.?o\\.?b\\.?`],
  ['issueDate', `date of issue|issue date|issued(?: on)?|iss`],
  ['expiryDate', `date of expir(?:y|ation)|expir(?:y|ation) date|expires(?: on)?|expiry|valid (?:until|thru|through|to)|exp`],
  ['documentNumber', `(?:national id|identity|id(?:entity)? card|identification|document|passport|licen[cs]e|dl|nid|card|id|personal)\\s*(?:no|number|num|#|n°|nr)\\b\\.?|nid|dln?(?=\\s*[:#]?\\s*[A-Z]?\\d)`],
  ['surname', `surname|last name|family name|ln`],
  ['given', `given names?|first names?|forenames?|fn`],
  ['fullName', `full name|name`],
  ['gender', `sex|gender`],
  ['nationality', `nationality|citizenship`],
  ['street', `(?:permanent |present |residential |home )?address|residence`],
]
const LABEL_RE = new RegExp(LABEL_PATTERNS.map(([, p], i) => `(?<l${i}>(?<![A-Za-z])(?:${p})(?![A-Za-z]))`).join('|'), 'gi')

function labelsIn(line: string): { key: LabelKey; start: number; end: number }[] {
  return [...line.matchAll(LABEL_RE)].map((m) => {
    const i = LABEL_PATTERNS.findIndex((_, n) => m.groups?.[`l${n}`] !== undefined)
    return { key: LABEL_PATTERNS[i][0], start: m.index, end: m.index + m[0].length }
  })
}
const clean = (s: string) => s.replace(/^[\s:;.,|/\\#*=_~-]+|[\s:;|/\\*=_~-]+$/g, '').replace(/\s+/g, ' ')
const nameLike = (s: string) => /^[\p{L}][\p{L}\s.'-]{1,60}$/u.test(s)

export function parseIdDocument(raw: string): IdDocument {
  const text = raw.replace(/\r/g, '')
  const found = new Map<IdFieldKey, IdField>()
  const put = (key: IdFieldKey, value: string | null | undefined, confidence: IdField['confidence']) => {
    const v = value ? clean(value) : ''
    if (v && !found.has(key)) found.set(key, { key, label: LABELS[key], value: v.slice(0, 200), confidence })
  }

  const mrz = parseMrz(text)
  if (mrz) {
    const c = mrz.valid ? 'certain' : 'inferred'
    put('fullName', tidyName(`${mrz.given} ${mrz.surname}`), c)
    put('documentNumber', mrz.number, c)
    put('dob', mrz.dob, 'certain')
    put('expiryDate', mrz.expiry, 'certain')
    if (mrz.sex === 'M' || mrz.sex === 'F') put('gender', mrz.sex === 'M' ? 'Male' : 'Female', c)
    put('nationality', countryByIso3(mrz.nationality), c)
  }

  const isLicence = /driv(?:er|ing)['’]?s? licen[cs]e/i.test(text)
  const monthFirst = isLicence && /\bUSA?\b|\b[A-Z]{2} \d{5}\b/.test(text)
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !/<{2,}/.test(l))
  const names: { surname?: string; given?: string } = {}

  lines.forEach((line, i) => {
    const labels = labelsIn(line)
    let datesTaken = 0
    labels.forEach((l, n) => {
      if (l.key === 'other') return
      const inline = clean(line.slice(l.end, labels[n + 1]?.start ?? line.length))
      const next = lines[i + 1] ?? ''
      // Values sit beside the label, or in the row below when the label row is bare.
      const below = inline || labelsIn(next).length ? '' : next
      if (l.key === 'dob' || l.key === 'issueDate' || l.key === 'expiryDate') {
        const own = findDates(inline, monthFirst)[0]
        const d = own ?? (inline ? undefined : findDates(below, monthFirst)[datesTaken])
        if (!own) datesTaken++
        if (d) put(l.key, d.value, d.sure ? 'inferred' : 'uncertain')
      } else if (l.key === 'gender') {
        const m = /\b(male|female|m|f)\b/i.exec(inline || below)
        if (m) put('gender', /^m/i.test(m[1]) ? 'Male' : 'Female', 'inferred')
      } else if (l.key === 'documentNumber') {
        const m = /[A-Z0-9][A-Z0-9-]*(?: \d[A-Z0-9-]*)*/i.exec((inline || below).toUpperCase())
        if (m && /\d.*\d.*\d/.test(m[0])) put('documentNumber', m[0], 'inferred')
      } else if (l.key === 'nationality') {
        const v = clean((inline || below).split(/\s{2,}/)[0] ?? '')
        if (nameLike(v)) put('nationality', countryByIso3(v.toUpperCase()) ?? tidyName(v), 'inferred')
      } else if (l.key === 'street') {
        const parts = inline ? [inline] : []
        for (let k = i + 1; k < lines.length && parts.length < 4 && !labelsIn(lines[k]).length; k++) parts.push(clean(lines[k]))
        putAddress(parts, put)
      } else {
        const v = clean(inline || below)
        if (!nameLike(v)) return
        if (l.key === 'surname') names.surname ??= v
        else if (l.key === 'given') names.given ??= v
        else if (l.key === 'fullName') put('fullName', tidyName(v), 'inferred')
      }
    })
  })
  if (names.surname || names.given) put('fullName', tidyName(`${names.given ?? ''} ${names.surname ?? ''}`), names.surname && names.given ? 'inferred' : 'uncertain')

  const type: IdDocument['type'] = mrz?.type === 'P' || /\bpassport\b/i.test(text) ? 'passport' : isLicence ? 'driver_license' : mrz || /identity|national id|\bid card\b|\bnid\b/i.test(text) ? 'id_card' : 'unknown'
  return { type, mrzVerified: !!mrz?.valid, fields: [...found.values()] }
}

function putAddress(parts: string[], put: (k: IdFieldKey, v: string | null | undefined, c: IdField['confidence']) => void): void {
  const rows = parts.filter(Boolean)
  if (!rows.length) return
  const all = rows.join(', ')
  // "Austin, TX 78701" style endings can be split reliably; anything else stays whole.
  const us = /^(.*?)[,\s]+([A-Za-z .'-]+?),?\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(all)
  const comma = /^(.*),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(all)
  const hit = comma ?? us
  if (hit) {
    put('street', hit[1], 'inferred')
    put('city', tidyName(hit[2]), 'inferred')
    put('state', hit[3], 'inferred')
    put('postalCode', hit[4], 'inferred')
    return
  }
  put('street', all, 'inferred')
  const last = rows[rows.length - 1].split(',').map((s) => s.trim()).pop() ?? ''
  const country = COUNTRIES.find((c) => c.name.toLowerCase() === last.toLowerCase())
  if (country) put('country', country.name, 'inferred')
  const postal = /\b(\d{4,6})\b(?!.*\b\d{4,6}\b)/.exec(all)
  if (postal) put('postalCode', postal[1], 'uncertain')
}
