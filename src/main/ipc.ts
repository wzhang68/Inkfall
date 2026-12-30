import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { dialog, Menu, ipcMain, nativeTheme, shell, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { language, setLanguage, t } from '@shared/i18n'
import type { Session, Settings, TreeNode } from '@shared/types'
import type { InvokeApi, RendererMessages } from '../preload/channels'
import type { AccessControl } from './access'
import { errorCode, errorMessage, fail, ok } from './errors'
import { renderPdf } from './export'
import { atomicWrite, createMarkdownFile, imageDirectory, readTextFile, renameEntry, writeImage, writeTextFile } from './files'
import { isDirectory } from './launch'
import { findLinkTarget } from './links'
import { cleanPath, MARKDOWN_EXTENSIONS, safeName } from './paths'
import type { RecentFiles } from './recent'
import { isLanguageTag, validateSession, validateSettings, type JsonStore, type StoredSession } from './store'
import { searchTree } from './tree'
import { createVoice, openPrivacySettings } from './voice'
import { FileWatcher, FolderWatcher } from './watcher'
import type { MainWindow } from './window'

interface Context {
  window: MainWindow
  access: AccessControl
  recent: RecentFiles
  settingsStore: JsonStore<Settings>
  settings: Settings
  sessionStore: JsonStore<StoredSession>
  /** the language of the interface was changed */
  translate: () => void
}

export interface Ipc {
  /** Resolves when all writes requested so far have finished. */
  flush(): Promise<unknown>
  /** Drops what belonged to a renderer that is gone. */
  reset(): void
  refresh(): void
}

export function registerIpc(ctx: Context): Ipc {
  const { window, access, recent, settingsStore, sessionStore } = ctx
  let settings = ctx.settings
  let session: Promise<StoredSession> | null = null
  /** restored files that have not been read yet: reading them is not "opening" them */
  const restored = new Set<string>()
  let folder: FolderWatcher | null = null
  let search: AbortController | null = null
  const files = new FileWatcher((event) => window.send('file-changed', event))
  const voice = createVoice((event) => window.send('dictation', event))

  const writes = new Set<Promise<unknown>>()
  function tracked<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
    return (...args) => {
      const running = fn(...args)
      writes.add(running)
      const done = (): void => void writes.delete(running)
      running.then(done, done)
      return running
    }
  }

  function noteOpened(path: string): void {
    // Files already open are being reloaded or saved, which should not reorder the list.
    if (!restored.delete(path) && !files.isWatching(path)) recent.add(path)
  }

  function openDialog(options: OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
    const win = window.browserWindow
    return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)
  }

  async function saveDialog(options: SaveDialogOptions): Promise<string | null> {
    const win = window.browserWindow
    const { canceled, filePath } = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options))
    return canceled || !filePath ? null : filePath
  }

  const fileName = (name: string): string => safeName(String(name))

  async function exportFile(
    defaultName: string,
    filter: { name: string; extensions: string[] },
    render: () => Promise<string | Uint8Array>
  ): ReturnType<InvokeApi['exportHtml']> {
    try {
      const path = await saveDialog({ defaultPath: fileName(defaultName), filters: [filter] })
      if (!path) return ok(null)
      await atomicWrite(path, await render())
      // So that the result can be revealed in Finder.
      await access.grantFile(path)
      return ok(path)
    } catch (error) {
      return fail('io', errorMessage(error))
    }
  }

  const api: InvokeApi = {
    async openFileDialog() {
      const { canceled, filePaths } = await openDialog({
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: t('dialog.markdown'), extensions: [...MARKDOWN_EXTENSIONS, 'txt', 'text'] },
          { name: t('dialog.all'), extensions: ['*'] }
        ]
      })
      if (canceled) return []
      for (const path of filePaths) await access.grantFile(path)
      return filePaths
    },

    async openFolderDialog() {
      const { canceled, filePaths } = await openDialog({ properties: ['openDirectory', 'createDirectory'] })
      if (canceled || !filePaths[0]) return null
      await access.grantFolder(filePaths[0])
      return filePaths[0]
    },

    async saveFileDialog(defaultName, defaultDir) {
      const name = fileName(defaultName)
      const path = await saveDialog({
        // A bare name lets macOS continue in the folder used last.
        defaultPath: defaultDir === null ? name : join(cleanPath(defaultDir), name),
        filters: [
          { name: 'Markdown', extensions: MARKDOWN_EXTENSIONS },
          { name: t('dialog.text'), extensions: ['txt'] }
        ]
      })
      if (path) await access.grantFile(path)
      return path
    },

    async grantDroppedPath(rawPath) {
      const path = cleanPath(rawPath)
      const info = await stat(path).catch(() => null)
      if (!info) return null
      if (info.isDirectory()) await access.grantFolder(path)
      else await access.grantFile(path)
      return { path, isDirectory: info.isDirectory() }
    },

    async readFile(rawPath) {
      const path = cleanPath(rawPath)
      if (!(await access.isFileAllowed(path))) return fail('not-allowed', t('io.notAllowed'))
      const result = await readTextFile(path)
      if (result.ok) {
        files.noteRead(path, result.value.mtimeMs)
        // An open document stays writable after another folder becomes the workspace.
        await access.grantFile(path)
        noteOpened(path)
      }
      return result
    },

    writeFile: tracked(async (req) => {
      const path = cleanPath(req.path)
      if (!(await access.isFileAllowed(path))) return fail('not-allowed', t('io.notAllowed'))
      const result = await files.duringWrite(
        path,
        () => writeTextFile({ ...req, path }),
        (r) => (r.ok ? r.value.mtimeMs : null)
      )
      if (result.ok) noteOpened(path)
      return result
    }),

    async watchFiles(paths) {
      const allowed: string[] = []
      for (const path of paths.map(cleanPath)) if (await access.isFileAllowed(path)) allowed.push(path)
      await files.watch(allowed)
    },

    async openFolder(rawPath) {
      if (rawPath === null) {
        folder?.close()
        folder = null
        await access.setWorkspace(null)
        return ok<TreeNode>({ name: '', path: '', children: [] })
      }
      const path = cleanPath(rawPath)
      if (!(await access.isFolderAllowed(path))) return fail('not-allowed', t('io.notAllowed'))
      if (!isDirectory(path)) return fail('not-found', t('io.ENOENT'))
      const next = new FolderWatcher(path, (tree) => window.send('tree-changed', tree))
      try {
        const tree = await next.start()
        folder?.close()
        folder = next
        await access.setWorkspace(path)
        return ok(tree)
      } catch (error) {
        return fail(errorCode(error) === 'ENOENT' ? 'not-found' : 'io', errorMessage(error))
      }
    },

    async searchFolder(query) {
      search?.abort()
      search = new AbortController()
      return folder ? searchTree(folder.tree, String(query), search.signal) : []
    },

    createFile: tracked(async (rawDir, name) => {
      const dir = cleanPath(rawDir)
      if (!(await access.isDirectoryAllowed(dir))) return fail('not-allowed', t('io.notAllowed'))
      return createMarkdownFile(dir, String(name))
    }),

    rename: tracked(async (rawPath, newName) => {
      const path = cleanPath(rawPath)
      if (!(await access.isEntryAllowed(path, isDirectory(path)))) return fail('not-allowed', t('io.notAllowed'))
      if (process.platform === 'win32') files.release()
      const result = await renameEntry(path, String(newName))
      if (result.ok) {
        await access.moveGrants(path, result.value)
        await files.renamed(path, result.value)
        recent.rename(path, result.value)
      }
      if (process.platform === 'win32') await files.refresh()
      return result
    }),

    trash: tracked(async (rawPath) => {
      const path = cleanPath(rawPath)
      if (!(await access.isEntryAllowed(path, isDirectory(path)))) return fail('not-allowed', t('io.notAllowed'))
      try {
        if (process.platform === 'win32') files.release()
        await shell.trashItem(path)
        recent.remove(path)
        return ok(null)
      } catch (error) {
        return fail('io', errorMessage(error))
      } finally {
        if (process.platform === 'win32') await files.refresh()
      }
    }),

    saveImage: tracked(async ({ docPath: rawDocPath, folder: imageFolder, suggestedName, data }) => {
      const docPath = cleanPath(rawDocPath)
      const dir = imageDirectory(docPath, String(imageFolder))
      if (!dir || !(await access.isFileAllowed(docPath)) || !(await access.isImageDirAllowed(docPath, dir))) {
        return fail('not-allowed', t('io.imagePlace'))
      }
      return writeImage(docPath, dir, String(suggestedName), new Uint8Array(data))
    }),

    exportHtml: (html, defaultName) =>
      exportFile(defaultName, { name: 'HTML', extensions: ['html'] }, async () => String(html)),

    exportPdf: (html, defaultName) =>
      exportFile(defaultName, { name: 'PDF', extensions: ['pdf'] }, () => renderPdf(String(html))),

    async openExternal(url) {
      if (URL.canParse(url) && ['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)) {
        await shell.openExternal(url)
      }
    },

    async resolveLink(rawDocPath, href) {
      const docPath = cleanPath(rawDocPath)
      if (!(await access.isFileAllowed(docPath))) return null
      const target = await findLinkTarget(docPath, String(href), folder?.root ?? null)
      if (!target) return null
      if (!target.isMarkdown) {
        shell.showItemInFolder(target.path)
        return null
      }
      await access.grantFile(target.path)
      return { path: target.path, hash: target.hash }
    },

    async revealInFinder(rawPath) {
      const path = cleanPath(rawPath)
      if ((await access.isFileAllowed(path)) || (await access.isDirectoryAllowed(path))) shell.showItemInFolder(path)
    },

    async getSettings() {
      return settings
    },

    setSettings: tracked(async (patch) => {
      settings = validateSettings({ ...settings, ...patch }, settings)
      nativeTheme.themeSource = settings.theme
      if (settings.language !== language()) {
        setLanguage(settings.language)
        ctx.translate()
      }
      await settingsStore.save(settings)
      return settings
    }),

    async loadSession() {
      const stored = await (session ??= sessionStore.load())
      for (const path of stored.granted) {
        if (path === stored.session?.folder) await access.grantFolder(path)
        else {
          await access.grantFile(path)
          restored.add(path)
        }
      }
      return stored.session
    },

    saveSession: tracked(async (raw: Session) => {
      const next = validateSession(raw)
      if (!next) throw new TypeError('Invalid session')
      const granted: string[] = []
      if (next.folder && (await access.isFolderAllowed(next.folder))) granted.push(next.folder)
      for (const { path } of next.tabs) if (path && (await access.isFileAllowed(path))) granted.push(path)
      const stored = { session: next, granted }
      session = Promise.resolve(stored)
      await sessionStore.save(stored)
    }),

    getRecentFiles: () => recent.existing(),

    async confirm({ message, detail, buttons, cancelId, danger }) {
      const options: Electron.MessageBoxOptions = {
        type: danger ? 'warning' : 'question',
        message,
        detail,
        buttons,
        cancelId,
        // Return must not trigger something destructive.
        defaultId: danger ? cancelId : 0
      }
      const win = window.browserWindow
      const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
      return response
    },

    async startDictation(language) {
      if (!isLanguageTag(language)) throw new TypeError('Expected a language tag')
      if (process.platform !== 'darwin') throw new Error('Dictation needs macOS')
      await voice.start(language)
    },

    openPrivacySettings
  }

  for (const [channel, handler] of Object.entries(api) as [string, (...args: unknown[]) => unknown][]) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!window.isSender(event)) throw new Error('Unexpected sender')
      return handler(...args)
    })
  }

  function onMessage<K extends keyof RendererMessages>(channel: K, fn: (payload: RendererMessages[K]) => void): void {
    ipcMain.on(channel, (event, payload) => {
      if (window.isSender(event)) fn(payload)
    })
  }
  onMessage('renderer-ready', () => window.onRendererReady())
  onMessage('stop-dictation', () => voice.stop())
  onMessage('cancel-dictation', () => voice.cancel())
  onMessage('close-window', () => window.browserWindow?.close())
  onMessage('close-ready', () => window.onCloseReady())
  onMessage('show-menu', ({ x, y }) => {
    const win = window.browserWindow
    if (win) Menu.getApplicationMenu()?.popup({ window: win, x: Math.round(x), y: Math.round(y) })
  })
  onMessage('set-title', (opts) => window.setTitle(opts))

  return {
    flush: () => Promise.allSettled([...writes, recent.idle()]),
    reset() {
      voice.cancel()
      files.close()
      folder?.close()
      folder = null
      void access.setWorkspace(null)
    },
    refresh: () => void files.refresh()
  }
}
