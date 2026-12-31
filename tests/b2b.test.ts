import { expect, it } from 'vitest'
import { Db } from '../src/main/db/sqlite'
import { migrate } from '../src/main/db/schema'
import { AuditService } from '../src/main/services/audit'
import { B2bService } from '../src/main/services/b2b'
import type { B2bInput } from '../src/shared/types'

it('creates and edits a business contact and records who did it', () => {
  const db = new Db(':memory:')
  migrate(db)
  const now = new Date().toISOString()
  db.run(
    `INSERT INTO users(id, username, username_lower, full_name, email, email_lower, password_hash, role, status, created_at, updated_at, preferences)
     VALUES ('u1','admin','admin','Admin','a@e.com','a@e.com','x','admin','active',?,?,'{}')`,
    [now, now],
  )
  const actor = { id: 'u1', username: 'admin', role: 'admin' as const }
  const b2b = new B2bService(db, new AuditService(db))
  const input: B2bInput = { companyName: 'Northwind', industry: 'Technology', website: '', workType: 'Web app', contactPerson: '', contactRole: '', phone: '', email: '', street: '', city: '', state: '', postalCode: '', country: '', countryIso2: '', status: 'Lead', notes: '', tags: [] }
  const made = b2b.create(input, actor)
  expect(made.updatedByUsername).toBe('admin')
  const edited = b2b.update(made.id, { ...input, status: 'Active' }, actor)
  expect(edited).toMatchObject({ status: 'Active', updatedByUsername: 'admin' })
})
