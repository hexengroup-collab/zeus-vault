import { useState } from 'react'
import { Database, Download, FileArchive, History, RotateCcw, Trash2, ShieldCheck } from 'lucide-react'
import { call, zeus } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { useSession } from '@/stores/session'
import { ConfirmModal } from '@/components/ConfirmModal'
import { toastError, toastOk } from '@/stores/toast'
import { bytes } from '@/lib/format'
import { formatTimestamp, relativeTime } from '@shared/time'
import type { BackupEntry, FolderPreset } from '@shared/types'
import { FOLDER_PRESETS } from '@shared/constants'

export function Backups() {
  const { user } = useSession()
  const isAdmin = user?.role === 'admin'
  const { data: backups, loading, reload } = useAsync(() => call(zeus.backup.list()), [])
  const { data: settings, reload: reloadSettings } = useAsync(() => call(zeus.settings.get()), [])
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState<'encrypted' | 'plain' | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<BackupEntry | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null)

  const [phrase, setPhrase] = useState('')
  const [phraseAgain, setPhraseAgain] = useState('')
  const [portableBusy, setPortableBusy] = useState(false)
  const [portableRestore, setPortableRestore] = useState(false)

  const exportPortable = async () => {
    if (portableBusy) return
    if (phrase !== phraseAgain) {
      toastError('Passphrases do not match', 'Type the same passphrase twice.')
      return
    }
    setPortableBusy(true)
    try {
      const saved = await call(zeus.backup.exportPortable(phrase))
      if (saved) {
        setPhrase('')
        setPhraseAgain('')
        toastOk('Recovery backup saved', `${bytes(saved.size)} · ${saved.filePath}`)
      }
    } catch (e) {
      toastError('Recovery backup failed', e instanceof Error ? e.message : undefined)
    } finally {
      setPortableBusy(false)
    }
  }

  const create = async (mode: 'encrypted' | 'plain') => {
    if (busy) return
    setBusy(mode)
    try {
      const entry = await call(zeus.backup.create({ mode, label: label.trim() || undefined }))
      setLabel('')
      toastOk('Backup sealed', `${bytes(entry.size)} · ${entry.mode}`)
      reload()
    } catch (e) {
      toastError('Backup failed', e instanceof Error ? e.message : undefined)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="micro-label flex items-center gap-2"><Database size={10} /> Vault Continuity</div>
      <h1 className="mt-1 font-condensed text-4xl font-bold leading-none tracking-tight text-vault-text">BACKUP & RESTORE</h1>
      <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.25em] text-vault-muted">Encrypted point-in-time snapshots · restore with automatic safety copy</p>

      {/* Create */}
      {isAdmin && (
        <div className="vault-panel mt-5 flex flex-wrap items-center gap-3 p-4">
          <select
            value={settings?.backupFolderPreset ?? 'vault'}
            onChange={async (e) => {
              try {
                await call(zeus.settings.update({ backupFolderPreset: e.target.value as FolderPreset }))
                reloadSettings()
                toastOk('Backup destination saved', e.target.value)
              } catch (err) {
                toastError('Update refused', err instanceof Error ? err.message : undefined)
              }
            }}
            className="vault-input h-10 px-2 text-[11px]"
            aria-label="Backup destination"
          >
            {FOLDER_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </div>
      )}
      {isAdmin && (
        <div className="vault-panel mt-5 flex flex-wrap items-center gap-3 p-4">
          <input className="vault-input h-10 min-w-52 flex-1 px-3" placeholder="Backup label (optional)…" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Backup label" />
          <button className="vault-btn vault-btn-primary" onClick={() => void create('encrypted')} disabled={!!busy}>
            <ShieldCheck size={12} /> {busy === 'encrypted' ? 'Sealing…' : 'Encrypted Backup'}
          </button>
          <button className="vault-btn" onClick={() => void create('plain')} disabled={!!busy} title="Unencrypted SQLite copy - handle with care">
            <Download size={12} /> {busy === 'plain' ? 'Copying…' : 'Plain Copy'}
          </button>
        </div>
      )}

      {isAdmin && (
        <div className="vault-panel mt-5 p-4">
          <div className="micro-label">Recovery backup · works on any computer</div>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-vault-text2">
            Regular encrypted snapshots only open on this Windows account. Keep a recovery backup on another drive to survive a disk failure, a new PC or a reinstall. Without its passphrase nobody can open it.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <input type="password" autoComplete="new-password" className="vault-input h-10 min-w-44 flex-1 px-3 font-mono" placeholder="Passphrase (12+ characters)" aria-label="Recovery passphrase" value={phrase} onChange={(e) => setPhrase(e.target.value)} />
            <input type="password" autoComplete="new-password" className="vault-input h-10 min-w-44 flex-1 px-3 font-mono" placeholder="Repeat passphrase" aria-label="Repeat recovery passphrase" value={phraseAgain} onChange={(e) => setPhraseAgain(e.target.value)} />
            <button className="vault-btn vault-btn-primary" onClick={() => void exportPortable()} disabled={portableBusy || !phrase}><ShieldCheck size={12} /> {portableBusy ? 'Sealing…' : 'Save recovery backup'}</button>
            <button className="vault-btn" onClick={() => setPortableRestore(true)} disabled={portableBusy || !phrase} title="Enter the backup's passphrase first"><RotateCcw size={12} /> Restore from file</button>
          </div>
        </div>
      )}

      {/* List */}
      <div className="mt-4 overflow-x-auto vault-scroll border border-vault-border-soft">
        <table className="w-full border-collapse text-left">
          <thead className="bg-[#0E1013]">
            <tr className="border-b border-vault-border">
              {['Snapshot', 'Mode', 'Size', 'Created', 'By', ''].map((h) => (
                <th key={h} className="px-3 py-2.5 font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-vault-text2">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(backups ?? []).map((b) => (
              <tr key={b.id} className="row-alt border-b border-white/[0.05]">
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <FileArchive size={13} strokeWidth={1.5} className={b.mode === 'encrypted' ? 'text-vault-green' : 'text-vault-amber'} />
                    <div>
                      <div className="max-w-64 truncate text-[11px] font-medium text-vault-text" title={b.path}>{b.label}</div>
                      <div className="font-mono text-[7.5px] text-vault-muted">{b.id.slice(0, 8)} · {b.status}</div>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2.5"><span className={`chip ${b.mode === 'encrypted' ? '!border-vault-green/40 !text-vault-green' : '!border-vault-amber/40 !text-vault-amber'}`}>{b.mode}</span></td>
                <td className="px-3 py-2.5 font-mono text-[9.5px] text-vault-text2">{bytes(b.size)}</td>
                <td className="px-3 py-2.5"><div className="font-mono text-[8.5px] text-vault-text2">{formatTimestamp(b.createdAt)}</div><div className="font-mono text-[7.5px] text-vault-muted">{relativeTime(b.createdAt)}</div></td>
                <td className="px-3 py-2.5 font-mono text-[8.5px] text-vault-text2">{b.createdBy}</td>
                <td className="px-3 py-2.5">
                  {isAdmin && (
                    <div className="flex items-center justify-end gap-1">
                      <button className="p-1.5 text-vault-muted transition-colors hover:text-vault-text" title="Restore this snapshot" onClick={() => setRestoreTarget(b)}><RotateCcw size={13} /></button>
                      <button className="p-1.5 text-vault-muted transition-colors hover:text-vault-red" title="Delete snapshot" onClick={() => setDeleteTarget(b)}><Trash2 size={13} /></button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!loading && backups && backups.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center"><div className="font-mono text-[10px] uppercase tracking-[0.3em] text-vault-muted">No snapshots yet - create the first one above</div></td></tr>
            )}
          </tbody>
        </table>
        {loading && <div className="p-6 text-center font-mono text-[9px] uppercase tracking-[0.35em] text-vault-muted">Reading vault manifest…</div>}
      </div>

      <div className="mt-3 flex items-start gap-2 border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-[9.5px] leading-snug text-vault-text2">
        <History size={12} className="mt-0.5 shrink-0 text-vault-muted" />
        Restore replaces the live database and immediately relaunches Zeus Vault. The current database is kept alongside it as <code className="font-mono">vault.db.pre-restore-*.bak</code> for manual recovery. Encrypted snapshots can only be unsealed by this vault's master key.
      </div>

      <ConfirmModal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete snapshot"
        message={`“${deleteTarget?.label}” will be permanently removed from disk. This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!deleteTarget) return
          try {
            await call(zeus.backup.delete(deleteTarget.id))
            toastOk('Snapshot deleted', deleteTarget.label)
            reload()
          } catch (e) {
            toastError('Delete failed', e instanceof Error ? e.message : undefined)
          }
        }}
      />
      <ConfirmModal
        open={portableRestore}
        onClose={() => setPortableRestore(false)}
        title="Restore recovery backup"
        message="The whole vault, including its accounts and passwords, will be replaced with the file you choose next, and Zeus Vault will relaunch. The current vault is kept in a pre-restore folder."
        confirmLabel="Choose File & Restore"
        danger={false}
        onConfirm={async () => {
          try {
            await call(zeus.backup.restorePortable(phrase))
          } catch (e) {
            toastError('Restore failed', e instanceof Error ? e.message : undefined)
          }
        }}
      />
      <ConfirmModal
        open={!!restoreTarget}
        onClose={() => setRestoreTarget(null)}
        title="Restore snapshot"
        message={`The live database will be replaced with “${restoreTarget?.label}” (${restoreTarget ? formatTimestamp(restoreTarget.createdAt) : ''}) and Zeus Vault will relaunch. A safety copy of the current database is kept. Continue?`}
        confirmLabel="Restore & Relaunch"
        danger={false}
        onConfirm={async () => {
          if (!restoreTarget) return
          try {
            await call(zeus.backup.restore(restoreTarget.id))
            // The application relaunches itself; nothing else to do.
          } catch (e) {
            toastError('Restore failed', e instanceof Error ? e.message : undefined)
          }
        }}
      />
    </div>
  )
}
