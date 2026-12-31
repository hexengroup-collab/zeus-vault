// Shared safety steps for every restore path: verify first, then swap.
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import type { Database } from 'better-sqlite3-multiple-ciphers'
import { AppError } from '../lib/errors'
import { deriveSubkey, fingerprintHex, openPortable } from '../lib/crypto'
import { osReference, wrapMaster } from './keyring'
import { encryptInPlace, isPlainDatabase, openDatabase } from '../db/encryption'
import { databaseKey, Vault, type VaultPaths } from './vault'
import { SCHEMA_VERSION } from '../db/schema'

const REQUIRED_TABLES = ['schema_migrations', 'application_settings', 'users', 'profiles', 'audit_logs']

export function removeSidecars(dbPath: string): void {
  // A leftover write-ahead log would be replayed onto the restored file.
  for (const suffix of ['-wal', '-shm']) fs.rmSync(`${dbPath}${suffix}`, { force: true })
}

/** Refuses any file that could not be opened as this vault after the swap. */
export function verifySnapshot(file: string, fingerprint: number, key: Buffer): void {
  let db: Database | null = null
  try {
    db = openDatabase(file, isPlainDatabase(file) ? null : key, { readonly: true })
    const first = (sql: string): unknown => Object.values((db!.prepare(sql).get() as Record<string, unknown> | undefined) ?? {})[0]
    if (first('PRAGMA quick_check') !== 'ok') throw new AppError('VALIDATION', 'The backup is damaged and was not restored.')
    const tables = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]).map((t) => t.name))
    if (REQUIRED_TABLES.some((t) => !tables.has(t))) throw new AppError('VALIDATION', 'This file is not a Zeus Vault backup.')
    if (Number(first('SELECT MAX(version) FROM schema_migrations')) > SCHEMA_VERSION) {
      throw new AppError('VALIDATION', 'This backup was made by a newer version of Zeus Vault. Update the app first.')
    }
    if (first(`SELECT value FROM application_settings WHERE key='vault.binding'`) !== `fp:${fingerprint}`) {
      throw new AppError('VALIDATION', 'This backup belongs to a different vault and cannot be opened with this key.')
    }
  } catch (e) {
    if (e instanceof AppError) throw e
    throw new AppError('VALIDATION', 'The backup is damaged and was not restored.')
  } finally {
    db?.close()
    removeSidecars(file)
  }
}

/** Verifies a staged backup and encrypts it when it comes from an older, unencrypted format. */
export function prepareSnapshot(file: string, fingerprint: number, key: Buffer): void {
  verifySnapshot(file, fingerprint, key)
  if (isPlainDatabase(file)) encryptInPlace(file, key)
  // Agent access is not brought back: the backup may hold keys that were revoked since.
  const db = openDatabase(file, key)
  try {
    if (db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='api_keys'`).get()) {
      db.prepare('UPDATE api_keys SET revoked_at = ? WHERE revoked_at IS NULL').run(new Date().toISOString())
    }
    db.prepare(`DELETE FROM application_settings WHERE key = 'mcp.token'`).run()
  } finally {
    db.close()
    removeSidecars(file)
  }
}

export interface PortableTarget {
  paths: VaultPaths
  /** The OS-protected wrapping key file. */
  wrapPath: string
  /** Stores a new wrapping key under OS protection. */
  writeWrapKey: (key: Buffer) => void
  /** Closes the live vault, if one is open. */
  closeLive: () => void
}

/**
 * Restores a passphrase-protected backup on this computer, with or without an
 * existing vault. Every current file is kept in a pre-restore folder, and put
 * back if any step of the swap fails.
 */
export function restorePortable(target: PortableTarget, sealed: Buffer, passphrase: string): { safetyDir: string | null } {
  let payload: Buffer
  try {
    payload = openPortable(sealed, passphrase)
  } catch {
    throw new AppError('VALIDATION', 'Wrong passphrase, or the file is damaged or not a Zeus Vault recovery backup. Nothing was changed.')
  }
  const { paths, wrapPath } = target
  const master = Buffer.from(payload.subarray(0, 32))
  const fingerprint = fingerprintHex(deriveSubkey(master, 'zeus-vault/field-encryption/v1'))
  Vault.ensureDirs(paths)
  const stamp = Date.now()
  const staged = `${paths.dbPath}.restore-${stamp}.tmp`
  const live = [paths.dbPath, `${paths.dbPath}-wal`, paths.keyFilePath, wrapPath]
  try {
    fs.writeFileSync(staged, payload.subarray(32), { mode: 0o600 })
    prepareSnapshot(staged, fingerprint, databaseKey(master))
  } catch (e) {
    fs.rmSync(staged, { force: true })
    throw e
  }

  target.closeLive()
  const present = live.filter((f) => fs.existsSync(f))
  const safetyDir = present.length ? path.join(paths.dataDir, `pre-restore-${stamp}`) : null
  const kept = (f: string) => path.join(safetyDir!, path.basename(f))
  try {
    if (safetyDir) {
      fs.mkdirSync(safetyDir, { recursive: true })
      for (const f of present) fs.copyFileSync(f, kept(f))
    }
    const wrapKey = randomBytes(32)
    const keyFile = wrapMaster(master, wrapKey, 'system', osReference())
    keyFile.fingerprint = fingerprint
    target.writeWrapKey(wrapKey)
    Vault.writeKeyFile(paths, keyFile)
    removeSidecars(paths.dbPath)
    fs.renameSync(staged, paths.dbPath)
    return { safetyDir }
  } catch (e) {
    fs.rmSync(staged, { force: true })
    for (const f of live) {
      if (!present.includes(f)) fs.rmSync(f, { force: true })
      else if (fs.existsSync(kept(f))) fs.copyFileSync(kept(f), f)
    }
    throw new AppError('RESTORE_ROLLED_BACK', `Restore failed and was rolled back. ${(e as Error).message}`)
  }
}
