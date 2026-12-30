import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, nativeTheme, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { t } from '@shared/i18n'
import type { MainEvents, RendererMessages } from '../preload/channels'
import { MIN_SIZE, restoreBounds, validateWindowState, type WindowState } from './bounds'
import { showContextMenu } from './context-menu'
import { JsonStore } from './store'

/** A hung renderer may delay closing by this much, not prevent it. */
const CLOSE_TIMEOUT_MS = 3000

const RENDERER_URL =
  process.env.ELECTRON_RENDERER_URL ?? pathToFileURL(join(import.meta.dirname, '../renderer/index.html')).href

const backgroundColor = (): string => (nativeTheme.shouldUseDarkColors ? '#1c1e21' : '#ffffff')

const isMac = process.platform === 'darwin'

/** Minimise, maximise and close on Windows, drawn over the page's title bar (44px with its border). */
const windowButtons = (): Electron.TitleBarOverlayOptions => ({
  color: '#00000000',
  symbolColor: nativeTheme.shouldUseDarkColors ? '#dfe2e6' : '#1f2328',
  height: 43
})

/** The single app window. It can be closed and opened again while the app keeps running. */
export class MainWindow {
  private win: BrowserWindow | null = null
  /** the renderer has attached its listeners */
  private ready = false
  private started = false
  private queue: (() => void)[] = []
  private finishClosing: (() => void) | null = null
  private quitting = false
  private readonly store: JsonStore<WindowState>
  private state: WindowState = { bounds: null, maximized: false }

  constructor(
    private readonly hooks: {
      /** resolves when everything the renderer asked to be written is on disk */
      flush: () => Promise<unknown>
      /** window closed, page reloaded or renderer crashed */
      rendererGone: () => void
      focused: () => void
    }
  ) {
    this.store = new JsonStore(join(app.getPath('userData'), 'window.json'), validateWindowState)
    app.on('before-quit', () => {
      this.quitting = true
    })
    nativeTheme.on('updated', () => {
      this.win?.setBackgroundColor(backgroundColor())
      if (!isMac) this.win?.setTitleBarOverlay(windowButtons())
    })
  }

  async load(): Promise<void> {
    this.state = await this.store.load()
  }

  get browserWindow(): BrowserWindow | null {
    return this.win
  }

  isSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    return this.win !== null && event.senderFrame === this.win.webContents.mainFrame
  }

  /** Sent only if there is a renderer listening; for state updates that would be stale later. */
  send<K extends keyof MainEvents>(channel: K, payload: MainEvents[K]): void {
    if (this.ready) this.win?.webContents.send(channel, payload)
  }

  /** Opens the window if necessary and sends as soon as the renderer is listening. */
  sendWhenReady<K extends keyof MainEvents>(channel: K, payload: MainEvents[K]): void {
    this.queue.push(() => this.send(channel, payload))
    if (this.ready) this.flushQueue()
    this.show()
  }

  onRendererReady(): void {
    this.ready = true
    this.flushQueue()
  }

  onCloseReady(): void {
    this.finishClosing?.()
  }

  setTitle({ title, path, dirty }: RendererMessages['set-title']): void {
    this.win?.setTitle(title)
    if (!isMac) return
    this.win?.setRepresentedFilename(path ?? '')
    this.win?.setDocumentEdited(dirty)
  }

  /** Opens the window; before this, requests to show it have no effect. */
  start(): void {
    this.started = true
    this.show()
  }

  show(): void {
    if (!this.started) return
    if (!this.win) {
      this.create()
      return
    }
    // Not visible yet means ready-to-show is still to come.
    if (this.win.isMinimized()) this.win.restore()
    if (this.win.isVisible()) this.win.focus()
  }

  private onRendererGone(): void {
    this.ready = false
    this.hooks.rendererGone()
  }

  private flushQueue(): void {
    for (const deliver of this.queue.splice(0)) deliver()
  }

  private create(): void {
    const workAreas = screen.getAllDisplays().map((display) => display.workArea)
    const win = new BrowserWindow({
      ...restoreBounds(this.state.bounds, workAreas),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      title: t('app.name'),
      ...(isMac
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 } }
        : { titleBarStyle: 'hidden', titleBarOverlay: windowButtons() }),
      backgroundColor: backgroundColor(),
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    })
    this.win = win
    this.ready = false
    if (this.state.maximized) win.maximize()

    win.once('ready-to-show', () => win.show())
    win.on('focus', () => this.hooks.focused())
    for (const event of ['resized', 'moved', 'maximize', 'unmaximize'] as const) {
      win.on(event as 'resized', () => this.rememberBounds())
    }
    win.on('close', (event) => {
      event.preventDefault()
      void this.close(win)
    })
    win.on('closed', () => {
      this.win = null
      this.onRendererGone()
      if (this.quitting) app.quit()
    })

    const { webContents } = win
    // Page load or reload: a new handshake is needed. Not did-start-navigation, which also fires
    // for navigations that will-navigate then blocks.
    webContents.on('did-navigate', () => this.onRendererGone())
    webContents.on('will-navigate', (event) => {
      if (event.url !== RENDERER_URL) event.preventDefault()
    })
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    webContents.on('context-menu', (_event, params) => showContextMenu(win, params))
    webContents.on('render-process-gone', (_event, { reason }) => {
      this.onRendererGone()
      this.finishClosing?.()
      if (reason !== 'clean-exit' && !win.isDestroyed()) void this.offerReload(win)
    })

    win.loadURL(RENDERER_URL).catch((error) => {
      if (!win.isDestroyed()) dialog.showErrorBox(t('window.loadFailed'), String(error))
    })
  }

  private rememberBounds(): void {
    if (!this.win) return
    this.state = { bounds: this.win.getNormalBounds(), maximized: this.win.isMaximized() }
    this.store.save(this.state).catch((error) => console.error('Cannot save window state', error))
  }

  /** Lets the renderer flush its session, waits for pending writes, then really closes. */
  private async close(win: BrowserWindow): Promise<void> {
    if (this.finishClosing) return
    this.rememberBounds()
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, CLOSE_TIMEOUT_MS)
      this.finishClosing = () => {
        clearTimeout(timer)
        resolve()
      }
      if (this.ready) this.send('before-close', null)
      else this.finishClosing()
    })
    await Promise.race([
      Promise.allSettled([this.hooks.flush(), this.store.idle()]),
      new Promise((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS))
    ])
    this.finishClosing = null
    // destroy() rather than close(): it does not depend on the renderer responding.
    if (!win.isDestroyed()) win.destroy()
  }

  private async offerReload(win: BrowserWindow): Promise<void> {
    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      message: t('window.stopped'),
      detail: t('window.stoppedDetail'),
      buttons: [t('menu.reload'), t('menu.closeWindow')],
      cancelId: 1
    })
    if (win.isDestroyed()) return
    if (response === 0) win.webContents.reload()
    else win.close()
  }
}
