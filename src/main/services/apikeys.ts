import type { Db } from '../db/sqlite'
import type { ApiKeyListItem, ApiKeyOptions } from '../../shared/types'
import { AppError, assertFound } from '../lib/errors'
import { randomHex, sha256Hex } from '../lib/crypto'
import type { AuditService, Actor } from './audit'

export interface GeneratedApiKey {
  id: string
  key: string
  hint: string
  label: string
  createdAt: string
}

/** Who an API key acts for, and what the key itself allows. */
export interface ApiKeyPrincipal {
  keyId: string
  userId: string
  username: string
  scope: 'read' | 'write'
  allowSecrets: boolean
}

const MAX_KEYS_PER_USER = 25

export class ApiKeysService {
  constructor(
    private db: Db,
    private audit: AuditService,
  ) {}

  private rowToItem(r: Record<string, unknown>): ApiKeyListItem {
    return {
      id: String(r.id),
      label: String(r.label ?? ''),
      hint: String(r.hint ?? ''),
      createdAt: String(r.created_at),
      lastUsedAt: (r.last_used_at as string) ?? null,
      ownerUsername: String(r.owner_username ?? ''),
      scope: r.scope === 'read' ? 'read' : 'write',
      allowSecrets: Number(r.allow_secrets) === 1,
      expiresAt: (r.expires_at as string) ?? null,
    }
  }

  generate(options: ApiKeyOptions, actor: Actor): GeneratedApiKey {
    const userId = actor.id
    if (!userId) throw new AppError('UNAUTHENTICATED', 'Authentication required.')
    const active = this.db.value<number>('SELECT COUNT(*) FROM api_keys WHERE owner_user_id = ? AND revoked_at IS NULL', [userId]) ?? 0
    if (active >= MAX_KEYS_PER_USER) throw new AppError('VALIDATION', 'Too many active API keys. Revoke one you no longer use first.')
    const scope = options.scope === 'read' ? 'read' : 'write'
    const allowSecrets = options.allowSecrets === true
    const days = options.expiresInDays
    if (days != null && !(Number.isInteger(days) && days >= 1 && days <= 3650)) throw new AppError('VALIDATION', 'The expiry must be between 1 and 3650 days.')
    const expiresAt = days ? new Date(Date.now() + days * 86_400_000).toISOString() : null
    const key = `zv_${randomHex(24)}`
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    const cleanLabel = String(options.label ?? '').trim().slice(0, 80)
    this.db.run('INSERT INTO api_keys(id, key_hash, hint, label, owner_user_id, owner_username, created_at, scope, allow_secrets, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [
      id, sha256Hex(key), key.slice(-4), cleanLabel, userId, actor.username, now, scope, allowSecrets ? 1 : 0, expiresAt,
    ])
    this.audit.record(actor, { eventType: 'APIKEY_CREATED', targetType: 'system', targetId: id, targetLabel: `API key ${key.slice(0, 8)}…${key.slice(-4)}`, detail: `${cleanLabel || 'unnamed key'} (${scope === 'read' ? 'read only' : 'read and write'}${allowSecrets ? ', passwords' : ''}${expiresAt ? `, expires ${expiresAt.slice(0, 10)}` : ''})` })
    return { id, key, hint: key.slice(-4), label: cleanLabel, createdAt: now }
  }

  list(ownerUserId: string | null, isAdmin: boolean): ApiKeyListItem[] {
    if (isAdmin) {
      return this.db.all<Record<string, unknown>>(
        'SELECT * FROM api_keys WHERE revoked_at IS NULL ORDER BY created_at DESC',
      ).map((r) => this.rowToItem(r))
    }
    return this.db.all<Record<string, unknown>>(
      'SELECT * FROM api_keys WHERE owner_user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC',
      [ownerUserId],
    ).map((r) => this.rowToItem(r))
  }

  revoke(id: string, actor: Actor): void {
    const row = assertFound(
      this.db.get<Record<string, unknown>>('SELECT * FROM api_keys WHERE id = ? AND revoked_at IS NULL', [id]),
      'API key',
    )
    if (String(row.owner_user_id) !== actor.id) {
      const actorRole = this.db.value<string>('SELECT role FROM users WHERE id = ?', [actor.id])
      if (actorRole !== 'admin') throw new AppError('FORBIDDEN', 'You can only revoke your own keys.')
    }
    this.db.run('UPDATE api_keys SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), id])
    this.audit.record(actor, { eventType: 'APIKEY_REVOKED', targetType: 'system', targetId: id, targetLabel: `API key ${String(row.hint)}`, detail: 'Key revoked' })
  }

  verify(plain: string): ApiKeyPrincipal | null {
    if (!/^zv_[0-9a-f]{48}$/.test(plain)) return null
    // Looking up the hash of a random 192-bit key gives nothing away through timing.
    const row = this.db.get<Record<string, unknown>>('SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL', [sha256Hex(plain)])
    if (!row) return null
    const now = Date.now()
    if (row.expires_at && !(Date.parse(String(row.expires_at)) > now)) return null
    if (!row.last_used_at || now - Date.parse(String(row.last_used_at)) > 60_000) {
      this.db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [new Date(now).toISOString(), String(row.id)])
    }
    return {
      keyId: String(row.id),
      userId: String(row.owner_user_id),
      username: String(row.owner_username),
      scope: row.scope === 'read' ? 'read' : 'write',
      allowSecrets: Number(row.allow_secrets) === 1,
    }
  }
}
