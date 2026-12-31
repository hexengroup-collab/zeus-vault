import fs from 'node:fs'
import path from 'node:path'
import type { Db } from '../db/sqlite'
import { AppError, assertFound } from '../lib/errors'
import { presetDir, ensureWritableDir } from '../lib/vision'
import { removeSidecars, verifySnapshot } from './restore'
import type { AuditService, Actor } from './audit'
import type { SettingsService } from './settings'
import type { BackupEntry } from '../../shared/types'

export class BackupService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private settings: SettingsService,
    private backupsDir: string,
    private createSnapshot: () => Buffer,
  ) {}

  create(mode: 'encrypted' | 'plain', label: string | undefined, actor: Actor): BackupEntry {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const safeLabel = (label ?? (mode === 'encrypted' ? 'Encrypted backup' : 'Plain backup')).trim().slice(0, 80) || 'Backup'
    const id = crypto.randomUUID()
    const s = this.settings.get()
    const dir = s.backupFolderPreset && s.backupFolderPreset !== 'vault' && s.backupFolderPreset !== 'custom' ? ensureWritableDir(presetDir(s.backupFolderPreset, this.backupsDir, this.backupsDir, 'backups')) : this.backupsDir
    let filePath: string
    if (mode === 'encrypted') {
      filePath = path.join(dir, `zeus-vault-${stamp}.zvbak`)
      fs.writeFileSync(filePath, this.createSnapshot())
    } else {
      filePath = path.join(dir, `zeus-vault-${stamp}.db`)
      const tmp = `${filePath}.tmp`
      this.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
      fs.renameSync(tmp, filePath)
    }
    const size = fs.statSync(filePath).size
    const now = new Date().toISOString()
    this.db.run('INSERT INTO database_backups(id, label, mode, path, size, fingerprint, created_by, created_at, status) VALUES (?,?,?,?,?,?,?,?,?)', [
      id, safeLabel, mode, filePath, size, null, actor.username, now, 'complete',
    ])
    this.prune(actor)
    this.audit.record(actor, { eventType: 'BACKUP_CREATED', targetType: 'system', detail: `${mode === 'encrypted' ? 'Encrypted' : 'Plain'} backup created: ${path.basename(filePath)}` })
    return { id, label: safeLabel, mode, path: filePath, size, createdAt: now, createdBy: actor.username, status: 'complete' }
  }

  /** Writes a passphrase-protected backup to a location the user picked. It is not listed or pruned. */
  exportPortable(filePath: string, seal: () => Buffer, actor: Actor): { filePath: string; size: number } {
    const data = seal()
    const tmp = `${filePath}.tmp`
    try {
      fs.writeFileSync(tmp, data, { mode: 0o600 })
      fs.renameSync(tmp, filePath)
    } catch (e) {
      fs.rmSync(tmp, { force: true })
      throw e
    }
    this.audit.record(actor, { eventType: 'BACKUP_CREATED', targetType: 'system', detail: `Recovery backup created: ${path.basename(filePath)}` })
    return { filePath, size: data.length }
  }

  private prune(actor: Actor): void {
    const retention = this.settings.get().backupRetention
    const rows = this.db.all<{ id: string; path: string }>('SELECT id, path FROM database_backups ORDER BY created_at DESC', [])
    const stale = rows.slice(retention)
    for (const row of stale) {
      try {
        fs.rmSync(row.path, { force: true })
      } catch {
        /* keep going */
      }
      this.db.run('DELETE FROM database_backups WHERE id = ?', [row.id])
    }
    if (stale.length) {
      this.audit.record(actor, { eventType: 'SETTINGS_UPDATED', targetType: 'system', detail: `Pruned ${stale.length} old backup(s); retention ${retention}` })
    }
  }

  list(): BackupEntry[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM database_backups ORDER BY created_at DESC').map((r) => ({
      id: String(r.id),
      label: String(r.label),
      mode: r.mode as BackupEntry['mode'],
      path: String(r.path),
      size: Number(r.size),
      createdAt: String(r.created_at),
      createdBy: String(r.created_by ?? ''),
      status: String(r.status),
    }))
  }

  delete(id: string, actor: Actor): void {
    const row = assertFound(this.db.get<{ id: string; path: string; label: string }>('SELECT id, path, label FROM database_backups WHERE id = ?', [id]), 'Backup')
    try {
      fs.rmSync(row.path, { force: true })
    } catch {
      /* file may be gone */
    }
    this.db.run('DELETE FROM database_backups WHERE id = ?', [id])
    this.audit.record(actor, { eventType: 'SETTINGS_UPDATED', targetType: 'system', detail: `Backup deleted: ${row.label}` })
  }

  /**
   * Restores an encrypted or plain backup over the live database. The backup is
   * decrypted and verified before anything is touched. Caller must relaunch the
   * application afterwards, also on RESTORE_ROLLED_BACK. The current database is kept as a
   * safety copy next to the original.
   */
  restore(id: string, decrypt: (payload: Buffer) => Buffer, fingerprint: number, actor: Actor): void {
    const row = assertFound(this.db.get<{ id: string; path: string; mode: string; label: string }>('SELECT id, path, mode, label FROM database_backups WHERE id = ?', [id]), 'Backup')
    if (!fs.existsSync(row.path)) throw new AppError('NOT_FOUND', 'Backup file is missing on disk.')
    const dbPath = this.db.path
    if (!dbPath || dbPath === ':memory:') throw new AppError('INTERNAL', 'Cannot restore an in-memory database.')
    const staged = `${dbPath}.restore-${Date.now()}.tmp`
    const safety = `${dbPath}.pre-restore-${Date.now()}.bak`
    try {
      if (row.mode === 'encrypted') {
        let plain: Buffer
        try {
          plain = decrypt(fs.readFileSync(row.path))
        } catch {
          throw new AppError('VALIDATION', 'The backup is damaged or belongs to a different vault. Nothing was changed.')
        }
        fs.writeFileSync(staged, plain, { mode: 0o600 })
      } else {
        fs.copyFileSync(row.path, staged)
      }
      verifySnapshot(staged, fingerprint)
      this.audit.record(actor, { eventType: 'BACKUP_RESTORED', targetType: 'system', detail: `Restore initiated from: ${row.label}` })
      // VACUUM INTO includes changes still in the write-ahead log; a file copy would not.
      this.db.exec(`VACUUM INTO '${safety.replace(/'/g, "''")}'`)
    } catch (e) {
      fs.rmSync(staged, { force: true })
      throw e
    }
    this.db.close()
    try {
      removeSidecars(dbPath)
      fs.renameSync(staged, dbPath)
    } catch (e) {
      fs.rmSync(staged, { force: true })
      try {
        fs.copyFileSync(safety, dbPath)
      } catch {
        /* leave safety file for manual recovery */
      }
      throw new AppError('RESTORE_ROLLED_BACK', `Restore failed and was rolled back. ${(e as Error).message}`)
    }
  }

  getDbPath(): string | null {
    return this.db.path !== ':memory:' ? this.db.path : null
  }
}
