import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow } from 'electron'

/** Slow remote images must not hold up an export for ever; it continues without them. */
const LOAD_TIMEOUT_MS = 20_000

export async function renderPdf(html: string): Promise<Uint8Array> {
  const dir = await mkdtemp(join(app.getPath('temp'), 'md-viewer-export-'))
  let win: BrowserWindow | null = null
  try {
    const file = join(dir, 'document.html')
    await writeFile(file, html)
    win = new BrowserWindow({
      show: false,
      webPreferences: {
        // In-memory session of its own, so the request filter does not affect the app window.
        partition: 'export',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false
      }
    })
    const url = pathToFileURL(file).href
    const { webContents } = win
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    webContents.on('will-navigate', (event) => event.preventDefault())
    // The document must not pull other local files into the PDF.
    webContents.session.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: details.url.startsWith('file:') && details.url !== url })
    })

    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LOAD_TIMEOUT_MS)
    })
    await Promise.race([win.loadURL(url), timeout]).finally(() => clearTimeout(timer))
    return await webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      // inches
      margins: { top: 0.7, bottom: 0.7, left: 0.7, right: 0.7 },
      generateTaggedPDF: true,
      generateDocumentOutline: true
    })
  } finally {
    win?.destroy()
    await rm(dir, { recursive: true, force: true })
  }
}
