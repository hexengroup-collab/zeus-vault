// The MCP server over real HTTP: who gets in, what each key may do, and what is recorded.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { AppContext } from '../src/main/services/context'
import { databaseKey } from '../src/main/services/vault'
import type { ApiKeyOptions } from '../src/shared/types'

const PASSWORD = 'Correct-Horse-42'
const SECRET = 'fictional-secret-77'
let root: string
let ctx: AppContext
let port: number
let admin: { id: string; username: string }
let profileId: string

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port
      s.close(() => resolve(p))
    })
  })

interface Reply { status: number; body: string }
const send = (body: string, headers: Record<string, string>, method = 'POST', url = '/mcp') =>
  new Promise<Reply>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, (res) => {
      let text = ''
      res.on('data', (d) => { text += d })
      res.on('end', () => resolve({ status: res.statusCode!, body: text }))
    })
    req.on('error', reject)
    req.end(body)
  })
const rpc = async (key: string, method: string, params: unknown = {}) => {
  const r = await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), { Authorization: `Bearer ${key}` })
  expect(r.status).toBe(200)
  const line = r.body.split('\n').find((l) => l.startsWith('data:'))
  return JSON.parse(line ? line.slice(5) : r.body).result
}
const tool = async (key: string, name: string, args: unknown = {}) => {
  const r = await rpc(key, 'tools/call', { name, arguments: args })
  const text = r.content[0].text as string
  return { error: !!r.isError, text, data: r.isError ? null : JSON.parse(text) }
}
const newKey = (options: ApiKeyOptions = {}, actor = admin) => ctx.apikeys!.generate(options, actor)
const toolNames = async (key: string) => ((await rpc(key, 'tools/list')).tools as { name: string }[]).map((t) => t.name)
const LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-mcp-'))
  ctx = new AppContext(root)
  ctx.initialize({ vaultName: 'Test', adminUsername: 'admin', adminFullName: 'Test Admin', adminEmail: 'admin@example.com', password: PASSWORD, confirmPassword: PASSWORD, seedDemoData: false } as never)
  ctx.auth!.login('admin', PASSWORD, { deviceName: 'test', remember: false } as never)
  admin = { id: ctx.auth!.requireUser().id, username: 'admin' }
  port = await freePort()
  ctx.settings!.update({ mcpEnabled: true, mcpPort: port }, 'admin')
  await ctx.mcp.start()
  profileId = (await tool(newKey().key, 'profiles_create', { fullName: 'Maria Example', city: 'Dhaka' })).data.id
  await tool(newKey().key, 'profiles_update', { idOrCode: profileId, password: SECRET })
})
afterAll(() => {
  ctx.mcp.stop()
  ctx.close()
  fs.rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  ctx.auth!.lockState.locked = false
  ctx.settings!.update({ mcpKeysWhileLocked: true }, 'admin')
})

describe('who gets in', () => {
  it('refuses websites, other hosts, other methods and bad input', async () => {
    const auth = { Authorization: `Bearer ${newKey().key}` }
    expect((await send(LIST, auth)).status).toBe(200)
    expect((await send(LIST, { ...auth, Origin: 'https://example.com' })).status).toBe(403)
    expect((await send(LIST, { ...auth, Origin: 'null' })).status).toBe(403)
    expect((await send(LIST, { ...auth, Host: `rebound.example.com:${port}` })).status).toBe(403)
    expect((await send('', auth, 'GET')).status).toBe(405)
    expect((await send('', auth, 'OPTIONS')).status).toBe(405)
    expect((await send(LIST, auth, 'POST', '/other')).status).toBe(404)
    expect((await send(LIST, { ...auth, 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await send('{broken', auth)).status).toBe(400)
    expect((await send('', { ...auth, 'Content-Length': String(64 * 1024 * 1024) }).catch(() => ({ status: 413 }))).status).toBe(413)
  })

  it('refuses missing, wrong, revoked and expired keys, and records it once', async () => {
    const revoked = newKey()
    ctx.apikeys!.revoke(revoked.id, admin)
    const expired = newKey({ expiresInDays: 1 })
    expect((await send(LIST, { Authorization: `Bearer ${expired.key}` })).status).toBe(200)
    ctx.vault!.db.run('UPDATE api_keys SET expires_at = ? WHERE id = ?', ['2020-01-01T00:00:00.000Z', expired.id])
    for (const key of ['', 'nonsense', `zv_${'0'.repeat(48)}`, revoked.key, expired.key]) {
      expect((await send(LIST, { Authorization: `Bearer ${key}` })).status).toBe(401)
    }
    expect((await send(LIST, {})).status).toBe(401)
    expect(ctx.vault!.db.value(`SELECT COUNT(*) FROM audit_logs WHERE event_type = 'MCP_AUTH_FAILED'`)).toBe(1)
  })

  it('stops accepting the old local token after a reset', async () => {
    const old = ctx.mcp.token()!
    expect((await send(LIST, { Authorization: `Bearer ${old}` })).status).toBe(200)
    const fresh = ctx.mcp.regenerateToken()
    await expect.poll(() => ctx.mcp.status().running).toBe(true)
    expect((await send(LIST, { Authorization: `Bearer ${old}` })).status).toBe(401)
    expect((await send(LIST, { Authorization: `Bearer ${fresh}` })).status).toBe(200)
  })
})

describe('locked vault', () => {
  it('keeps API keys working by default and stops them when the setting is off', async () => {
    const { key } = newKey()
    ctx.auth!.lockState.locked = true
    expect((await tool(key, 'profiles_list')).data.total).toBe(1)
    expect((await tool(key, 'dashboard_overview')).error).toBe(false)
    // The local token belongs to the signed-in session, so it always stops.
    expect((await tool(ctx.mcp.token()!, 'profiles_list')).text).toContain('LOCKED')
    ctx.settings!.update({ mcpKeysWhileLocked: false }, 'admin')
    expect((await tool(key, 'profiles_list')).text).toContain('LOCKED')
    ctx.auth!.lockState.locked = false
    expect((await tool(key, 'profiles_list')).error).toBe(false)
  })
})

describe('stdio session', () => {
  it('follows locks, sign-ins and sign-outs made in the app', () => {
    const agent = new AppContext(root)
    agent.open()
    const locked = () => {
      agent.auth!.restoreSession('agent')
      return agent.auth!.lockState.locked
    }
    expect(locked()).toBe(false)
    ctx.auth!.lock()
    expect(locked()).toBe(true)
    ctx.auth!.login('admin', PASSWORD, { deviceName: 'test' })
    expect(locked()).toBe(false)
    agent.close()
  })
})

describe('what a key may do', () => {
  it('offers and runs only reading tools for a read-only key', async () => {
    const { key } = newKey({ scope: 'read' })
    const names = await toolNames(key)
    expect(names).toContain('profiles_get')
    expect(names).not.toContain('profiles_update')
    expect(names).not.toContain('export_profiles')
    expect((await tool(key, 'profiles_update', { idOrCode: profileId, fullName: 'Changed' })).text).toMatch(/not found/i)
    expect(ctx.profiles!.get(profileId, admin, { trackView: false }).basic.fullName).toBe('Maria Example')
  })

  it('returns passwords only to keys that allow it, and records each read', async () => {
    const reads = () => ctx.vault!.db.value<number>(`SELECT COUNT(*) FROM audit_logs WHERE event_type = 'MCP_SECRET_READ'`)
    const plain = newKey().key
    expect((await tool(plain, 'profiles_get', { idOrCode: profileId })).text).not.toContain(SECRET)
    expect((await tool(plain, 'profiles_get', { idOrCode: profileId, includeSensitive: true })).text).toContain('FORBIDDEN')
    expect((await tool(plain, 'export_profiles', { includeSensitive: true })).text).toContain('FORBIDDEN')
    expect(reads()).toBe(0)
    const trusted = newKey({ scope: 'read', allowSecrets: true }).key
    expect((await tool(trusted, 'profiles_get', { idOrCode: profileId, includeSensitive: true })).data.account.password).toBe(SECRET)
    expect(reads()).toBe(1)
  })

  it('follows the role of the owner, also after it changes', async () => {
    ctx.users!.create({ fullName: 'Second Person', username: 'second', email: 'second@example.com', password: PASSWORD, role: 'readonly' }, admin as never)
    const second = { id: ctx.vault!.db.value<string>(`SELECT id FROM users WHERE username = 'second'`)!, username: 'second' }
    const { key } = newKey({ allowSecrets: true }, second)
    const names = await toolNames(key)
    expect(names).not.toContain('profiles_create')
    expect(names).not.toContain('users_list')
    expect((await tool(key, 'profiles_get', { idOrCode: profileId, includeSensitive: true })).text).toContain('FORBIDDEN')
    expect(names).not.toContain('export_profiles')
    ctx.vault!.db.run(`UPDATE users SET status = 'suspended' WHERE id = ?`, [second.id])
    expect((await tool(key, 'profiles_list')).text).toContain('suspended')
  })

  it('keeps earlier keys unlimited and validates new ones', () => {
    const { id } = newKey()
    ctx.vault!.db.run(`INSERT INTO api_keys(id, key_hash, owner_user_id, created_at) VALUES ('old', 'h', ?, '')`, [admin.id])
    const list = ctx.apikeys!.list(admin.id, true)
    expect(list.find((k) => k.id === 'old')).toMatchObject({ scope: 'write', allowSecrets: true, expiresAt: null })
    expect(list.find((k) => k.id === id)).toMatchObject({ scope: 'write', allowSecrets: false, expiresAt: null })
    expect(() => newKey({ expiresInDays: 0 })).toThrow(/expiry/)
    expect(() => newKey({ expiresInDays: Number.NaN })).toThrow(/expiry/)
  })
})

describe('tools', () => {
  it('marks every tool and offers the document and ID card tools', async () => {
    const { tools } = await rpc(newKey().key, 'tools/list')
    for (const t of tools) expect(t.annotations?.openWorldHint).toBe(false)
    expect(tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['documents_search', 'documents_text', 'id_card_scan', 'id_card_apply', 'profiles_semantic_search', 'users_list']))
    expect(tools).toHaveLength(29)
  })

  it('saves ID card fields that can be searched afterwards', async () => {
    const { key } = newKey()
    const png = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#dfe8ee' } }).png().toBuffer()
    const saved = await tool(key, 'id_card_apply', { profileId, type: 'id_card', fields: [{ key: 'documentNumber', value: '1990 2233 4455' }], images: [{ name: 'card.png', dataUrl: `data:image/png;base64,${png.toString('base64')}` }] })
    expect(saved.text).toContain(profileId)
    expect((await tool(key, 'profiles_list', { search: '199022334455' })).data.total).toBe(1)
    expect((await tool(key, 'documents_search', { text: 'nothing here' })).data).toEqual([])
  })
})

describe('restore', () => {
  it('does not bring agent access back', () => {
    const { key } = newKey()
    const entry = ctx.backup!.create('with keys', admin)
    expect(ctx.apikeys!.verify(key)).not.toBeNull()
    ctx.mcp.stop()
    ctx.backup!.restore(entry.id, (p) => ctx.vault!.decryptSnapshot(p), ctx.vault!.fingerprints.field, databaseKey(ctx.vault!.masterKey), admin)
    ctx = new AppContext(root)
    ctx.open()
    expect(ctx.apikeys!.verify(key)).toBeNull()
    expect(ctx.mcp.token()).toBeNull()
  })
})
