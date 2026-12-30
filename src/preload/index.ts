import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { Api, Unsubscribe } from '@shared/types'
import type { InvokeApi, MainEvents, RendererMessages } from './channels'

function invoke<K extends keyof InvokeApi>(channel: K): InvokeApi[K] {
  return ((...args: unknown[]) => ipcRenderer.invoke(channel, ...args)) as InvokeApi[K]
}

function on<K extends keyof MainEvents>(channel: K, cb: (payload: MainEvents[K]) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: MainEvents[K]): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.off(channel, listener)
  }
}

function send<K extends keyof RendererMessages>(channel: K, payload: RendererMessages[K]): void {
  ipcRenderer.send(channel, payload)
}

const grantDroppedPath = invoke('grantDroppedPath')

const api: Api = {
  openFileDialog: invoke('openFileDialog'),
  openFolderDialog: invoke('openFolderDialog'),
  saveFileDialog: invoke('saveFileDialog'),
  async pathForDroppedFile(file) {
    // Empty for files that do not come from disk, such as an image dragged out of a web page.
    const path = webUtils.getPathForFile(file)
    return path ? grantDroppedPath(path) : null
  },

  readFile: invoke('readFile'),
  writeFile: invoke('writeFile'),
  watchFiles: invoke('watchFiles'),
  onFileChanged: (cb) => on('file-changed', cb),

  openFolder: invoke('openFolder'),
  onTreeChanged: (cb) => on('tree-changed', cb),
  searchFolder: invoke('searchFolder'),
  createFile: invoke('createFile'),
  rename: invoke('rename'),
  trash: invoke('trash'),
  saveImage: invoke('saveImage'),

  exportHtml: invoke('exportHtml'),
  exportPdf: invoke('exportPdf'),

  openExternal: invoke('openExternal'),
  resolveLink: invoke('resolveLink'),
  revealInFinder: invoke('revealInFinder'),

  getSettings: invoke('getSettings'),
  setSettings: invoke('setSettings'),
  loadSession: invoke('loadSession'),
  saveSession: invoke('saveSession'),
  getRecentFiles: invoke('getRecentFiles'),
  confirm: invoke('confirm'),

  startDictation: invoke('startDictation'),
  stopDictation: () => send('stop-dictation', null),
  cancelDictation: () => send('cancel-dictation', null),
  onDictation: (cb) => on('dictation', cb),
  openPrivacySettings: invoke('openPrivacySettings'),

  onCommand: (cb) => on('command', cb),
  onOpenPath: (cb) => on('open-path', cb),
  onBeforeClose: (cb) => on('before-close', () => cb()),
  closeReady: () => send('close-ready', null),
  rendererReady: () => send('renderer-ready', null),
  showMenu: (at) => send('show-menu', at),
  setTitle: (opts) => send('set-title', opts)
}

contextBridge.exposeInMainWorld('api', api)

// The built-in window.close() destroys the window at once, skipping before-close and with it the
// last session save. Route it through the regular way of closing.
contextBridge.executeInMainWorld({
  func: (close: () => void) => {
    window.close = close
  },
  args: [() => send('close-window', null)]
})
