import fs from 'node:fs'
import path from 'node:path'
import {
  decryptBuffer,
  deriveSubkey,
  encryptBuffer,
  fingerprintHex,
  randomHex,
  sealPortable,
} from '../lib/crypto'
import { cleanUpAfterEncryption, encryptInPlace, isPlainDatabase } from '../db/encryption'
import { Db } from '../db/sqlite'
import { migrate } from '../db/schema'
import type { KeyFile, KeyProtection } from './keyring'
import { osReference, unwrapMaster, wrapMaster } from './keyring'

export interface VaultPaths {
  dataDir: string
  imagesDir: string
  backupsDir: string
  exportsDir: string
  logsDir: string
  keyFilePath: string
  dbPath: string
}

export function resolveVaultPaths(rootDataDir: string): VaultPaths {
  const dataDir = path.join(rootDataDir, 'vault-data')
  return {
    dataDir,
    imagesDir: path.join(dataDir, 'images'),
    backupsDir: path.join(dataDir, 'backups'),
    exportsDir: path.join(dataDir, 'exports'),
    logsDir: path.join(dataDir, 'logs'),
    keyFilePath: path.join(dataDir, 'vault.key'),
    dbPath: path.join(dataDir, 'vault.db'),
  }
}

export const databaseKey = (master: Buffer): Buffer => deriveSubkey(master, 'zeus-vault/database-encryption/v1')

export class Vault {
  readonly paths: VaultPaths
  readonly db: Db
  readonly masterKey: Buffer
  readonly fieldKey: Buffer
  readonly backupKey: Buffer
  readonly fingerprints: { field: number; db: number }
  readonly createdAt: string
  readonly protection: KeyProtection

  private constructor(paths: VaultPaths, db: Db, master: Buffer, keyFile: KeyFile) {
    this.paths = paths
    this.db = db
    this.masterKey = master
    this.fieldKey = deriveSubkey(master, 'zeus-vault/field-encryption/v1')
    this.backupKey = deriveSubkey(master, 'zeus-vault/backup-encryption/v1')
    this.fingerprints = {
      field: fingerprintHex(this.fieldKey),
      db: fingerprintHex(deriveSubkey(master, 'zeus-vault/database-binding/v1')),
    }
    this.createdAt = keyFile.createdAt
    this.protection = keyFile.protection
  }

  static isInitialized(paths: VaultPaths): boolean {
    return fs.existsSync(paths.keyFilePath) && fs.existsSync(paths.dbPath)
  }

  static readKeyFile(paths: VaultPaths): KeyFile {
    return JSON.parse(fs.readFileSync(paths.keyFilePath, 'utf8')) as KeyFile
  }

  static writeKeyFile(paths: VaultPaths, file: KeyFile): void {
    const tmp = `${paths.keyFilePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, paths.keyFilePath)
  }

  static ensureDirs(paths: VaultPaths): void {
    for (const dir of [paths.dataDir, paths.imagesDir, paths.backupsDir, paths.exportsDir, paths.logsDir]) {
      fs.mkdirSync(dir, { recursive: true })
    }
  }

  /** Creates a brand new vault protected by the OS keychain wrapper key. */
  static initialize(paths: VaultPaths, wrapKey: Buffer): Vault {
    Vault.ensureDirs(paths)
    const master = Buffer.from(randomHex(32), 'hex')
    const file = wrapMaster(master, wrapKey, 'system', osReference())
    file.fingerprint = fingerprintHex(deriveSubkey(master, 'zeus-vault/field-encryption/v1'))
    Vault.writeKeyFile(paths, file)
    return Vault.open(paths, wrapKey)
  }

  static open(paths: VaultPaths, wrapKey: Buffer): Vault {
    Vault.ensureDirs(paths)
    const keyFile = Vault.readKeyFile(paths)
    const master = unwrapMaster(keyFile, wrapKey)
    const key = databaseKey(master)
    cleanUpAfterEncryption(paths.dbPath)
    // Vaults made before 1.2.0 were not encrypted as a whole. If the conversion
    // fails (for example a full disk) the vault still opens, the Security Center
    // reports it, and the next start tries again.
    if (isPlainDatabase(paths.dbPath)) {
      Vault.assertBinding(paths.dbPath, keyFile)
      try {
        encryptInPlace(paths.dbPath, key)
      } catch (e) {
        console.error('[vault] database encryption failed', e)
      }
    }
    const db = new Db(paths.dbPath, isPlainDatabase(paths.dbPath) ? null : key)
    const { applied } = migrate(db)
    if (applied.includes(4)) {
      // Rewrite the file so deleted secret copies are physically gone.
      try { db.exec('VACUUM') } catch { /* ignore */ }
    }
    const binding = db.value<string>(`SELECT value FROM application_settings WHERE key = 'vault.binding'`) ?? ''
    if (binding && binding !== `fp:${keyFile.fingerprint}`) {
      db.close()
      throw new Error('Vault key does not match this database (binding mismatch).')
    }
    const now = new Date().toISOString()
    if (!binding) {
      db.run(`INSERT OR REPLACE INTO application_settings(key, value, updated_at) VALUES ('vault.binding', ?, ?)`, [
        `fp:${keyFile.fingerprint}`,
        now,
      ])
      db.run(`INSERT OR IGNORE INTO application_settings(key, value, updated_at) VALUES ('vault.created_at', ?, ?)`, [
        keyFile.createdAt,
        now,
      ])
    }
    return new Vault(paths, db, master, keyFile)
  }

  /** Never encrypt a database that belongs to another vault: its own key could no longer open it. */
  private static assertBinding(file: string, keyFile: KeyFile): void {
    const db = new Db(file)
    try {
      const known = db.value(`SELECT 1 FROM sqlite_master WHERE name = 'application_settings'`)
      const binding = known ? db.value<string>(`SELECT value FROM application_settings WHERE key = 'vault.binding'`) : ''
      if (binding && binding !== `fp:${keyFile.fingerprint}`) throw new Error('Vault key does not match this database (binding mismatch).')
    } finally {
      db.close()
    }
  }

  /** Encrypts safety copies that older versions left unencrypted next to the vault. */
  encryptOldCopies(): void {
    const keyFile = Vault.readKeyFile(this.paths)
    for (const name of fs.readdirSync(this.paths.dataDir)) {
      const file = path.join(this.paths.dataDir, name)
      if (!/^vault\.db\..*\.bak$/.test(name) || !isPlainDatabase(file)) continue
      try {
        Vault.assertBinding(file, keyFile)
        encryptInPlace(file, databaseKey(this.masterKey))
      } catch (e) {
        console.error('[vault] could not encrypt an old safety copy', e)
      }
    }
  }

  get databaseEncrypted(): boolean {
    return this.db.key !== null
  }

  /** Re-wraps the master key under a new wrapping key (e.g. after OS keychain reset). */
  rewrap(wrapKey: Buffer, protection: KeyProtection): void {
    const file = wrapMaster(this.masterKey, wrapKey, protection, protection === 'system' ? osReference() : null)
    file.createdAt = this.createdAt
    file.fingerprint = this.fingerprints.field
    Vault.writeKeyFile(this.paths, file)
  }

  private snapshot(): Buffer {
    const snapshotPath = path.join(this.paths.dataDir, `snapshot-${randomHex(6)}.db`)
    this.db.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`)
    try {
      return fs.readFileSync(snapshotPath)
    } finally {
      fs.rmSync(snapshotPath, { force: true })
    }
  }

  createEncryptedSnapshot(): Buffer {
    return encryptBuffer(this.snapshot(), this.backupKey)
  }

  /** A backup that carries its own key, sealed by a passphrase, for use on any computer. */
  createPortableSnapshot(passphrase: string): Buffer {
    return sealPortable(Buffer.concat([this.masterKey, this.snapshot()]), passphrase)
  }

  decryptSnapshot(payload: Buffer): Buffer {
    return decryptBuffer(payload, this.backupKey)
  }

  sizeOnDisk(): number {
    try {
      let total = fs.statSync(this.paths.dbPath).size
      const wal = `${this.paths.dbPath}-wal`
      if (fs.existsSync(wal)) total += fs.statSync(wal).size
      return total
    } catch {
      return 0
    }
  }

  close(): void {
    this.db.close()
  }
}
