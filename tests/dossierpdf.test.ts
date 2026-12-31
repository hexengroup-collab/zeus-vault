// The printed dossier has to show the whole record, in any script, and only show secrets on request.
import { expect, it } from 'vitest'
import { AuditService } from '../src/main/services/audit'
import { ProfilesService, fullAddress } from '../src/main/services/profiles'
import { SettingsService } from '../src/main/services/settings'
import { dossierHtml, listHtml, PRINT_LIMITS } from '../src/main/services/dossierpdf'
import { Db } from '../src/main/db/sqlite'
import { migrate } from '../src/main/db/schema'
import { randomBytes } from 'node:crypto'
import type { ProfileInput } from '../src/shared/types'

const PIXEL = 'data:image/png;base64,iVBORw0KGgo='
const input: ProfileInput = {
  basic: { fullName: 'রহিম উদ্দিন', username: 'v-user', dob: '1990-03-14', gender: 'v-gender', nationality: 'v-nationality', country: 'v-country', countryIso2: 'BD', state: 'v-state', city: 'v-city', preferredLanguage: 'v-language', timezone: 'v-zone', profileStatus: 'Active', categoryId: null, tags: ['v-tag'], notes: `v-notes <script>x</script> ${'long '.repeat(80)}v-end` },
  contact: { primaryPhone: '+1000000', secondaryPhone: '+2000000', phoneCountryCode: '', primaryEmail: 'one@example.com', secondaryEmail: 'two@example.com', altEmail: 'three@example.com', website: 'https://v-site.example', contactPreference: 'v-preference', socialLinks: [{ label: 'v-social', url: 'https://social.example/v' }] },
  address: { street: 'v-street', apartment: 'v-apartment', city: 'v-town', state: 'v-region', postalCode: 'v-postcode', country: 'v-land', countryCode: '' },
  account: { loginUsername: 'v-login', loginEmail: 'login@example.com', password: 'secret-password', clearPassword: false, accountProvider: 'v-provider', accountCreatedAt: '2020-01-01', lastLogin: '2021-01-01', status: 'Active', recoveryInfo: 'secret-recovery', notes: 'v-account-notes' },
  professional: { occupation: 'v-occupation', jobTitle: 'v-title', company: 'v-company', industry: 'v-industry', website: 'https://work.example', workEmail: 'work@example.com', workPhone: '+3000000', notes: 'v-work-notes' },
  custom: { fields: [{ label: 'ID card number', value: '1990 2233 4455', type: 'text' }, { label: 'Pin', value: 'secret-pin', type: 'secret' }, { label: 'Blood group', value: 'v-blood', type: 'text' }], personalNotes: 'v-personal', internalNotes: 'v-internal', personalTags: ['v-ptag'] },
}

function make() {
  const db = new Db(':memory:')
  migrate(db)
  const now = new Date().toISOString()
  db.run(`INSERT INTO users(id, username, username_lower, full_name, email, email_lower, password_hash, role, status, created_at, updated_at, created_by, preferences) VALUES ('u','admin','admin','A','a@e.com','a@e.com','x','admin','active',?,?,'u','{}')`, [now, now])
  const actor = { id: 'u', username: 'admin' }
  const profiles = new ProfilesService(db, new AuditService(db), new SettingsService(db), randomBytes(32))
  const { id } = profiles.create(input, actor)
  profiles.addAttachment(id, 'v-scan.png', 'image/png', PIXEL, 'identity', actor)
  profiles.setAvatar(id, PIXEL, actor)
  profiles.update(id, { ...input, basic: { ...input.basic, city: 'v-newcity' }, account: { ...input.account, password: '', recoveryInfo: '' } }, actor)
  const detail = profiles.get(id, actor)
  return (includeSensitive: boolean, limits?: (typeof PRINT_LIMITS)[number]) => dossierHtml({ detail, history: profiles.fieldHistory(id), includeSensitive, exportedBy: 'admin', address: fullAddress(detail), texts: [{ name: 'v-scan.png', text: 'v-scanned words' }], limits })
}

it('prints every filled field, the pictures, the files and the history', () => {
  const html = make()(false)
  const values = JSON.stringify(input).match(/v-[a-z]+(?:-notes)?|\+\d000000|[a-z]+@example\.com|1990 2233 4455/g)!
  expect(values.length).toBeGreaterThan(35)
  for (const v of [...values, 'রহিম উদ্দিন', 'v-newcity', 'v-scan.png', 'ID document', 'Change history', 'v-scanned words', 'v-end']) expect(html, v).toContain(v)
  expect(html.split(PIXEL)).toHaveLength(3)
})

it('hides secrets unless asked for, and never lets a value become markup', () => {
  const print = make()
  expect(print(false)).not.toMatch(/secret-/)
  expect(print(false)).toContain('Stored in the vault, not printed')
  for (const s of ['secret-password', 'secret-recovery', 'secret-pin']) expect(print(true)).toContain(s)
  expect(print(true)).not.toContain('<script')
  expect(listHtml([{ fullName: '<b>x', password: 'secret' }], false, 'admin')).not.toMatch(/<b>x|secret/)
})

it('says in the printout what is missing and where to find it', () => {
  const html = make()(false, PRINT_LIMITS[3])
  expect(html).toContain('printable summary')
  expect(html).toContain('Digital copy')
  expect(html).toMatch(/type <b>ZV-\d{4}-\d{6}<\/b> in the search bar/)
  for (const s of ['Profile notes: shortened here', '1 more pictures', '1 more files', 'Text read from 1 scan']) expect(html).toContain(s)
  for (const s of ['v-end', 'v-scanned words']) expect(html).not.toContain(s)
  expect(html).toContain('1990 2233 4455')
})
