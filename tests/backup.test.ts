// Backup and restore on real files: nothing may be lost, and a bad backup must never replace a good vault.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { Vault, resolveVaultPaths } from '../src/main/services/vault'
import { BackupService } from '../src/main/services/backup'
import { AuditService } from '../src/main/services/audit'
import { SettingsService } from '../src/main/services/settings'
import { restorePortable } from '../src/main/services/restore'
import { waitForKeychain } from '../src/main/lib/keychain'
import { decryptField, encryptField, openPortable, sealPortable } from '../src/main/lib/crypto'

const roots: string[] = []
const actor = { id: 'admin-id', username: 'admin' }
const PHRASE = 'correct horse battery 42'

function machine() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-backup-'))
  roots.push(root)
  const paths = resolveVaultPaths(root)
  const wrapPath = path.join(root, 'wrap.key')
  const writeWrapKey = (k: Buffer) => fs.writeFileSync(wrapPath, k)
  const open = () => Vault.open(paths, fs.readFileSync(wrapPath))
  const target = (live?: Vault) => ({ paths, wrapPath, writeWrapKey, closeLive: () => live?.close() })
  const init = () => {
    const k = randomBytes(32)
    writeWrapKey(k)
    return Vault.initialize(paths, k)
  }
  const service = (v: Vault) => {
    const settings = new SettingsService(v.db)
    return new BackupService(v.db, new AuditService(v.db), settings, paths.backupsDir, () => v.createEncryptedSnapshot())
  }
  return { root, paths, wrapPath, open, init, target, service }
}
const put = (v: Vault, value: string) => v.db.run(`INSERT OR REPLACE INTO application_settings(key, value, updated_at) VALUES ('test.note', ?, '')`, [encryptField(value, v.fieldKey)])
const read = (v: Vault) => decryptField(v.db.value<string>(`SELECT value FROM application_settings WHERE key='test.note'`)!, v.fieldKey)
const leftovers = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.startsWith('snapshot-'))

afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true })
})

describe('snapshot restore', () => {
  for (const mode of ['encrypted', 'plain'] as const) {
    it(`restores a ${mode} backup and keeps a complete safety copy`, () => {
      const m = machine()
      const v = m.init()
      put(v, 'before')
      const b = m.service(v).create(mode, undefined, actor)
      put(v, 'after')
      m.service(v).restore(b.id, (p) => v.decryptSnapshot(p), v.fingerprints.field, actor)
      const restored = m.open()
      expect(read(restored)).toBe('before')
      restored.close()
      // The safety copy holds the very latest change, which was still in the write-ahead log.
      const safety = fs.readdirSync(m.paths.dataDir).find((f) => f.includes('.pre-restore-'))!
      fs.copyFileSync(path.join(m.paths.dataDir, safety), m.paths.dbPath)
      const old = m.open()
      expect(read(old)).toBe('after')
      old.close()
      expect(leftovers(m.paths.dataDir)).toEqual([])
    })
  }

  it('refuses damaged and foreign backups without touching the live vault', () => {
    const m = machine()
    const v = m.init()
    put(v, 'live')
    const s = m.service(v)
    const attempt = (id: string) => () => s.restore(id, (p) => v.decryptSnapshot(p), v.fingerprints.field, actor)

    const enc = s.create('encrypted', undefined, actor)
    const bytes = fs.readFileSync(enc.path)
    bytes[bytes.length - 5] ^= 1
    fs.writeFileSync(enc.path, bytes)
    expect(attempt(enc.id)).toThrow(/damaged/)

    const plain = s.create('plain', undefined, actor)
    fs.writeFileSync(plain.path, 'not a database at all')
    expect(attempt(plain.id)).toThrow(/damaged/)

    const other = machine()
    const ov = other.init()
    const foreign = other.service(ov).create('plain', undefined, actor)
    fs.copyFileSync(foreign.path, plain.path)
    ov.close()
    expect(attempt(plain.id)).toThrow(/different vault/)

    expect(read(v)).toBe('live')
    expect(leftovers(m.paths.dataDir)).toEqual([])
    v.close()
  })
})

describe('recovery backup', () => {
  it('restores on a computer that has never seen the vault', () => {
    const a = machine()
    const v = a.init()
    put(v, 'travels')
    const file = v.createPortableSnapshot(PHRASE)
    v.close()
    const b = machine()
    expect(restorePortable(b.target(), file, PHRASE).safetyDir).toBeNull()
    const restored = b.open()
    expect(read(restored)).toBe('travels')
    // The new computer's own snapshots work from then on.
    const snap = b.service(restored).create('encrypted', undefined, actor)
    expect(restored.decryptSnapshot(fs.readFileSync(snap.path)).subarray(0, 15).toString()).toBe('SQLite format 3')
    restored.close()
  })

  it('replaces an existing vault and keeps the old one usable', () => {
    const a = machine()
    const av = a.init()
    put(av, 'from a')
    const file = av.createPortableSnapshot(PHRASE)
    av.close()
    const b = machine()
    const bv = b.init()
    put(bv, 'from b')
    const { safetyDir } = restorePortable(b.target(bv), file, PHRASE)
    const now = b.open()
    expect(read(now)).toBe('from a')
    now.close()
    fs.copyFileSync(path.join(safetyDir!, 'vault.db'), b.paths.dbPath)
    fs.copyFileSync(path.join(safetyDir!, 'vault.key'), b.paths.keyFilePath)
    fs.copyFileSync(path.join(safetyDir!, 'wrap.key'), b.wrapPath)
    const old = b.open()
    expect(read(old)).toBe('from b')
    old.close()
  })

  it('rejects a wrong passphrase and every kind of tampering', () => {
    const m = machine()
    const v = m.init()
    put(v, 'live')
    const file = v.createPortableSnapshot(PHRASE)
    let closed = false
    const target = { ...m.target(), closeLive: () => { closed = true } }
    expect(() => restorePortable(target, file, 'wrong horse battery 42')).toThrow(/Wrong passphrase/)
    for (const at of [0, 20, 35, 50, file.length - 1]) {
      const bad = Buffer.from(file)
      bad[at] ^= 1
      expect(() => restorePortable(target, bad, PHRASE)).toThrow(/Nothing was changed/)
    }
    expect(closed).toBe(false)
    expect(read(v)).toBe('live')
    v.close()
  })

  it('rolls back when the swap fails half way', () => {
    const m = machine()
    const v = m.init()
    put(v, 'live')
    const file = v.createPortableSnapshot(PHRASE)
    const target = { ...m.target(v), writeWrapKey: () => { fs.writeFileSync(m.wrapPath, 'garbage'); throw new Error('disk full') } }
    expect(() => restorePortable(target, file, PHRASE)).toThrow(/rolled back/)
    const again = m.open()
    expect(read(again)).toBe('live')
    again.close()
    expect(leftovers(m.paths.dataDir)).toEqual([])
  })

  it('reveals nothing readable and bounds the key derivation cost', () => {
    const sealed = sealPortable(Buffer.from('SQLite format 3 secret'), PHRASE)
    expect(sealed.includes('SQLite')).toBe(false)
    expect(openPortable(sealed, PHRASE).toString()).toContain('secret')
    const costly = Buffer.from(sealed)
    costly.writeUInt32BE(0xffffffff, 8)
    expect(() => openPortable(costly, PHRASE)).toThrow(/parameters/)
  })
})

describe('operating system key', () => {
  it('waits until the key is saved, and only on Windows', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-keychain-'))
    const opts = { platform: 'win32', timeoutMs: 60, everyMs: 10 }
    expect(await waitForKeychain(dir, { ...opts, platform: 'linux' })).toBe(true)
    expect(await waitForKeychain(dir, opts)).toBe(false)
    fs.writeFileSync(path.join(dir, 'Local State'), '{"os_cry')
    const waiting = waitForKeychain(dir, { ...opts, timeoutMs: 5000 })
    setTimeout(() => fs.writeFileSync(path.join(dir, 'Local State'), '{"os_crypt":{"encrypted_key":"abc"}}'), 40)
    expect(await waiting).toBe(true)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
