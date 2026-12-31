/**
 * Stdio MCP shim for agents that speak stdio JSON-RPC
 * (a coding agent or editor when adding the raw app as an MCP server).
 *
 * Usage (launched by an MCP client):
 *   Zeus Vault.exe --mcp-serve
 * or with Electron:
 *   electron . --mcp-serve
 *
 * The shim simply forwards every MCP tool call to the in-process MCP layer.
 * It reuses the same AppContext lifecycle as the app and requires the same
 * unlocked session state: if the vault is not unlocked the tools return a
 * structured error telling the user to unseal the vault in the app.
 */
import fs from 'node:fs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { AppError } from '../lib/errors'
import { AppContext } from '../services/context'
import { McpLayer } from './server'

export async function runMcpStdio(ctx: AppContext | null): Promise<void> {
  const appCtx = ctx ?? new AppContext(process.cwd())
  const opened = appCtx.open()
  if (opened && !appCtx.settings!.get().mcpEnabled) {
    throw new Error('The MCP layer is turned off. An administrator can turn it on in Settings.')
  }
  // The app is another process: locking or signing out there must count here too.
  const sync = () => {
    if (!appCtx.settings!.get().mcpEnabled) throw new AppError('UNAVAILABLE', 'The MCP layer is turned off in Settings.')
    if (!appCtx.auth!.restoreSession(appCtx.deviceName())) throw new AppError('UNAUTHENTICATED', 'Sign in to the Zeus Vault app first.')
  }
  if (opened) {
    try {
      sync()
    } catch {
      /* tools will report the locked state */
    }
  }
  const layer = new McpLayer(appCtx, sync)
  const server = layer.buildServer()
  // Electron on Windows replaces process.stdin with a stream that is already at
  // its end, so read the pipe the agent opened directly.
  const input = process.platform === 'win32' ? fs.createReadStream('', { fd: 0, autoClose: false }) : process.stdin
  const transport = new StdioServerTransport(input)
  if (!opened) {
    process.stderr.write('[zeus-vault-mcp] vault not initialized or unavailable; tools will report errors\n')
  }
  // Runs until the agent closes the connection.
  const closed = new Promise<void>((resolve) => {
    input.once('end', resolve)
    input.once('error', () => resolve())
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- the SDK only offers this callback
    server.server.onclose = resolve
  })
  await server.connect(transport)
  process.stderr.write('[zeus-vault-mcp] stdio transport ready\n')
  await closed
  appCtx.close()
}
