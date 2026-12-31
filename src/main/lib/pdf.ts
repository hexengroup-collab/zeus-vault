// Prints a self-contained HTML page to PDF with the app's own browser engine,
// so every script is shaped correctly and long text wraps.
export interface PdfOptions {
  footer: string
  landscape?: boolean
}
export type HtmlToPdf = (html: string, options: PdfOptions) => Promise<Uint8Array>

export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Counts the pages of a PDF made by htmlToPdf, which stores page objects uncompressed. */
export const pageCount = (pdf: Uint8Array): number => Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0

let printed = 0

export const htmlToPdf: HtmlToPdf = async (html, { footer, landscape = false }) => {
  const { BrowserWindow, session } = await import('electron')
  // An in-memory session that can load this one page and nothing else.
  const box = session.fromPartition(`pdf-${++printed}`)
  const url = 'https://dossier.invalid/'
  box.protocol.handle('https', (request) =>
    request.url === url
      ? new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'" } })
      : new Response(null, { status: 404 }),
  )
  const win = new BrowserWindow({ show: false, webPreferences: { session: box, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    await win.loadURL(url)
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape,
      printBackground: true,
      margins: { top: 0.55, bottom: 0.7, left: 0.6, right: 0.6 },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;margin:0 0.6in;font:7px 'Segoe UI',sans-serif;color:#666;display:flex;justify-content:space-between"><span>${escapeHtml(footer)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      generateTaggedPDF: true,
      generateDocumentOutline: true,
    })
  } finally {
    win.destroy()
    box.protocol.unhandle('https')
  }
}
