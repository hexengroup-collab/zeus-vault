import fs from 'node:fs'
import path from 'node:path'

/**
 * On Windows the key behind safeStorage is kept in Chromium's "Local State"
 * file, which is saved some seconds after the first launch. If the app stops
 * before that, everything sealed with the key is lost. Wait until it is saved.
 * Returns false when that could not be confirmed in time.
 */
export async function waitForKeychain(sessionDataDir: string, { platform = process.platform as string, timeoutMs = 20_000, everyMs = 100 } = {}): Promise<boolean> {
  if (platform !== 'win32') return true
  const file = path.join(sessionDataDir, 'Local State')
  for (const end = Date.now() + timeoutMs; ; ) {
    try {
      const state = JSON.parse(fs.readFileSync(file, 'utf8')) as { os_crypt?: { encrypted_key?: string } }
      if (state.os_crypt?.encrypted_key) return true
    } catch {
      /* not written yet, or being replaced */
    }
    if (Date.now() >= end) return false
    await new Promise((r) => setTimeout(r, everyMs))
  }
}
