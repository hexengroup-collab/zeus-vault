// Local OCR for image attachments + document text search.
// Tesseract runs fully offline with bundled eng.traineddata.
import path from 'node:path'
import { createRequire } from 'node:module'
import { createWorker, type Worker } from 'tesseract.js'
import sharp from 'sharp'
import { dataUrlToBuffer } from '../lib/vision'
import { AppError } from '../lib/errors'
import type { Db } from '../db/sqlite'
import type { Actor } from './audit'

const require = createRequire(import.meta.url)

export interface DocStatus {
  queued: number
  processing: number
  done: number
  failed: number
  lastError: string | null
}

function ocrDir(): string {
  try {
    const electron = require('electron') as { app?: { getAppPath: () => string } }
    if (electron.app?.getAppPath) return path.join(electron.app.getAppPath(), 'resources', 'ocr')
  } catch {
    /* not in Electron (tests) */
  }
  const candidates = [
    path.join(__dirname, '..', '..', 'resources', 'ocr'),
    path.join(process.cwd(), 'resources', 'ocr'),
  ]
  for (const c of candidates) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs') as typeof import('node:fs')
      if (fs.existsSync(path.join(c, 'eng.traineddata'))) return c
    } catch {
      /* keep looking */
    }
  }
  return candidates[0]
}

/**
 * Prepares a scan for OCR: upright, dark-on-white, greyscale, contrast
 * stretched, and enlarged when the text is likely too small for Tesseract.
 */
export async function prepareForOcr(dataUrl: string): Promise<Buffer> {
  const { data, info } = await sharp(dataUrlToBuffer(dataUrl))
    .rotate()
    .flatten({ background: '#ffffff' })
    .toColourspace('b-w')
    .normalise()
    .png()
    .toBuffer({ resolveWithObject: true })
  const long = Math.max(info.width, info.height)
  const target = long < 1000 ? Math.min(long * 3, 2000) : Math.min(long, 4000)
  if (target === long) return data
  return sharp(data).resize({ width: Math.max(1, Math.round((info.width * target) / long)), kernel: 'lanczos3' }).png().toBuffer()
}

interface Row {
  attachment_id: string
  profile_id: string
  status: 'queued' | 'processing' | 'done' | 'failed'
}

export class DocsService {
  private worker: Promise<Worker> | null = null
  private users = 0
  private running = false

  constructor(private db: Db) {}

  /** Shares one OCR engine and frees it when idle: it holds a lot of memory. */
  private async withWorker<T>(fn: (worker: Worker) => Promise<T>): Promise<T> {
    this.users++
    try {
      this.worker ??= createWorker('eng', 1, { langPath: ocrDir(), gzip: false, cacheMethod: 'none', logger: () => {} })
      return await fn(await this.worker)
    } finally {
      await this.release()
    }
  }

  private async release(): Promise<void> {
    if (--this.users > 0) return
    const worker = this.worker
    this.worker = null
    await worker?.then((w) => w.terminate()).catch(() => undefined)
  }

  /** Reads an image, turning it when the text is sideways or upside down. */
  readImage(dataUrl: string): Promise<{ text: string; angle: number }> {
    return this.withWorker(async (worker) => {
      const scan = await prepareForOcr(dataUrl)
      let best = { text: '', angle: 0, confidence: -1 }
      for (const angle of [0, 90, 270, 180]) {
        const { data } = await worker.recognize(angle ? await sharp(scan).rotate(angle).png().toBuffer() : scan)
        if (data.confidence > best.confidence) best = { text: data.text ?? '', angle, confidence: data.confidence }
        if (best.confidence >= 60) break
      }
      return { text: best.text.slice(0, 20000), angle: best.angle }
    })
  }

  text(attachmentId: string): { status: string; text: string } {
    const r = this.db.get<{ status: string; text: string }>('SELECT status, text FROM document_text WHERE attachment_id = ?', [attachmentId])
    return { status: r?.status ?? 'none', text: r?.text ?? '' }
  }

  /** Resumes work interrupted by a shutdown and drains anything still queued. */
  resume(): void {
    if (this.running) return
    this.db.run(`UPDATE document_text SET status='queued' WHERE status='processing'`)
    this.db.background(this.drain())
  }

  enqueue(attachmentId: string, profileId: string): void {
    this.db.run('INSERT OR REPLACE INTO document_text(attachment_id, profile_id, status, updated_at) VALUES (?,?, ?,? ) ON CONFLICT(attachment_id) DO UPDATE SET status=? , updated_at=?', [
      attachmentId,
      profileId,
      'queued',
      new Date().toISOString(),
      'queued',
      new Date().toISOString(),
    ])
    this.db.background(this.drain())
  }

  enqueueAll(): { queued: number } {
    const rows = this.db.all<{ id: string; profile_id: string }>(`SELECT id, profile_id FROM attachments WHERE mime LIKE 'image/%'`)
    const done = new Set(this.db.all<{ attachment_id: string }>(`SELECT attachment_id FROM document_text WHERE status='done'`).map((r) => r.attachment_id))
    let n = 0
    for (const a of rows) {
      if (done.has(a.id)) continue
      this.enqueue(a.id, a.profile_id)
      n++
    }
    return { queued: n }
  }

  status(actor: Actor): DocStatus {
    void actor
    const rows = this.db.all<{ status: string; c: number }>('SELECT status, COUNT(*) c FROM document_text GROUP BY status')
    const out: DocStatus = { queued: 0, processing: 0, done: 0, failed: 0, lastError: null }
    for (const r of rows) {
      const k = String(r.status) as 'queued' | 'processing' | 'done' | 'failed'
      if (k === 'queued' || k === 'processing' || k === 'done' || k === 'failed') out[k] = Number(r.c)
    }
    out.lastError = this.db.get<{ error: string | null }>(`SELECT error FROM document_text WHERE status='failed' AND error IS NOT NULL ORDER BY updated_at DESC LIMIT 1`)?.error ?? null
    return out
  }

  async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    this.users++ // hold the engine for the whole queue, not per document
    try {
      let row = this.db.get<Row>(`SELECT attachment_id, profile_id, status FROM document_text WHERE status='queued' ORDER BY updated_at ASC LIMIT 1`)
      while (row) {
        this.db.run(`UPDATE document_text SET status='processing', updated_at=? WHERE attachment_id=?`, [new Date().toISOString(), row.attachment_id])
        try {
          const att = this.db.get<{ blob: string }>(`SELECT blob FROM attachments WHERE id=?`, [row.attachment_id])
          if (!att) throw new Error('Attachment no longer exists')
          const { text } = await this.readImage(att.blob)
          this.db.run(`UPDATE document_text SET status='done', text=?, error=NULL, updated_at=? WHERE attachment_id=?`, [
            text,
            new Date().toISOString(),
            row.attachment_id,
          ])
        } catch (e) {
          this.db.run(`UPDATE document_text SET status='failed', error=?, updated_at=? WHERE attachment_id=?`, [
            e instanceof Error ? e.message.slice(0, 200) : String(e),
            new Date().toISOString(),
            row.attachment_id,
          ])
        }
        await new Promise((r) => setTimeout(r, 25))
        row = this.db.get<Row>(`SELECT attachment_id, profile_id, status FROM document_text WHERE status='queued' ORDER BY updated_at ASC LIMIT 1`)
      }
    } finally {
      await this.release()
      this.running = false
    }
    // Pick up anything queued while the engine was shutting down.
    if (this.db.get(`SELECT 1 FROM document_text WHERE status='queued' LIMIT 1`)) this.db.background(this.drain())
  }

  search(text: string): { attachmentId: string; profileId: string; name: string; snippet: string }[] {
    const q = text.trim()
    if (!q) throw new AppError('VALIDATION', 'Provide search text.')
    // Every word must appear, in any order: OCR text breaks phrases across lines.
    const terms = [...new Set(q.toLowerCase().split(/\s+/))].slice(0, 12)
    const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
    const phrase = flat(q).toLowerCase()
    const rows = this.db.all<{ attachment_id: string; profile_id: string; name: string; text: string }>(
      `SELECT dt.attachment_id, dt.profile_id, a.name, dt.text FROM document_text dt JOIN attachments a ON a.id = dt.attachment_id
       WHERE dt.status='done' AND ${terms.map(() => `dt.text LIKE ? ESCAPE '|'`).join(' AND ')} ORDER BY dt.updated_at DESC LIMIT 50`,
      terms.map((t) => `%${t.replace(/[%_|]/g, (c) => `|${c}`)}%`),
    )
    return rows
      .map((r) => {
        const page = flat(r.text)
        const lower = page.toLowerCase()
        const exact = lower.indexOf(phrase)
        const idx = Math.max(0, exact >= 0 ? exact : lower.indexOf(terms[0]))
        const snippet = page.slice(Math.max(0, idx - 40), idx + phrase.length + 80).trim()
        return { exact: exact >= 0, hit: { attachmentId: r.attachment_id, profileId: r.profile_id, name: r.name, snippet } }
      })
      .toSorted((a, b) => Number(b.exact) - Number(a.exact))
      .map((r) => r.hit)
  }
}
