// Whole-file database encryption (SQLCipher 4 format: AES-256 with a keyed
// integrity check on every page, including the write-ahead log).
import fs from 'node:fs'
import Database from 'better-sqlite3-multiple-ciphers'

const HEADER = 'SQLite format 3\0'

/** Opens a database file. Without a key it is read as an ordinary, unencrypted file. */
export function openDatabase(file: string, key?: Buffer | null, options: Database.Options = {}): Database.Database {
  const db = new Database(file, options)
  if (!key) return db
  try {
    if (key.length !== 32) throw new Error('The database key must be 32 bytes.')
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    // A raw key: it is already uniformly random, so no password stretching is needed.
    db.pragma(`key="x'${key.toString('hex')}'"`)
    db.prepare('SELECT count(*) FROM sqlite_master').get()
    return db
  } catch (e) {
    db.close()
    throw e
  }
}

export function isPlainDatabase(file: string): boolean {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const head = Buffer.alloc(HEADER.length)
    fs.readSync(fd, head, 0, head.length, 0)
    return head.toString('latin1') === HEADER
  } catch {
    return false
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

function flush(file: string): void {
  const fd = fs.openSync(file, 'r+')
  try {
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

/** Best effort: SSDs and copy-on-write disks may keep old blocks. */
function wipe(file: string): void {
  const fd = fs.openSync(file, 'r+')
  try {
    const zeros = Buffer.alloc(1024 * 1024)
    for (let at = 0, size = fs.fstatSync(fd).size; at < size; at += zeros.length) fs.writeSync(fd, zeros, 0, Math.min(zeros.length, size - at), at)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.rmSync(file, { force: true })
}

const rowCounts = (db: Database.Database): string => {
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`).all() as { name: string }[]
  return JSON.stringify(tables.map(({ name }) => [name, (db.prepare(`SELECT count(*) AS c FROM "${name.replace(/"/g, '""')}"`).get() as { c: number }).c]))
}

/**
 * Encrypts an unencrypted database file in place. The encrypted copy is built
 * and checked first and then replaces the original in one step, so an
 * interruption at any point leaves one complete, usable file.
 */
export function encryptInPlace(file: string, key: Buffer): void {
  const staged = `${file}.encrypting`
  const old = `${file}.unencrypted`
  const remove = (f: string) => {
    for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${f}${suffix}`, { force: true })
  }
  remove(staged)
  try {
    const source = openDatabase(file)
    let before: string
    try {
      // Bring changes that are still in the write-ahead log into the file.
      source.pragma('wal_checkpoint(TRUNCATE)')
      source.pragma('journal_mode=DELETE')
      before = rowCounts(source)
    } finally {
      source.close()
    }
    fs.copyFileSync(file, staged)
    const copy = openDatabase(staged)
    try {
      copy.pragma(`cipher='sqlcipher'`)
      copy.pragma('legacy=4')
      copy.pragma(`rekey="x'${key.toString('hex')}'"`)
    } finally {
      copy.close()
    }
    if (isPlainDatabase(staged)) throw new Error('The database copy was not encrypted.')
    const check = openDatabase(staged, key, { readonly: true })
    try {
      if (check.pragma('quick_check', { simple: true }) !== 'ok' || rowCounts(check) !== before) throw new Error('The encrypted database copy is incomplete.')
    } finally {
      check.close()
    }
    flush(staged)
    remove(old)
    try {
      fs.linkSync(file, old) // keeps a handle on the old content so it can be wiped after the swap
    } catch {
      /* not supported on this disk */
    }
    fs.renameSync(staged, file)
  } catch (e) {
    remove(staged)
    remove(old)
    throw e
  }
  cleanUpAfterEncryption(file)
}

/** Removes what an interrupted conversion may have left behind. */
export function cleanUpAfterEncryption(file: string): void {
  try {
    const old = `${file}.unencrypted`
    if (!fs.existsSync(old)) return
    // Interrupted before the swap: both names still point at the live file.
    if (isPlainDatabase(file)) fs.rmSync(old, { force: true })
    else wipe(old)
  } catch {
    /* retried at the next start */
  }
}
