import type { Api, DictationEvent } from '@shared/types'

/** Api methods that are answered by main through ipcRenderer.invoke, under their own name. */
export type InvokeApi = Omit<
  Api,
  | 'pathForDroppedFile'
  | 'onFileChanged'
  | 'onTreeChanged'
  | 'stopDictation'
  | 'cancelDictation'
  | 'onDictation'
  | 'onCommand'
  | 'onOpenPath'
  | 'onBeforeClose'
  | 'closeReady'
  | 'rendererReady'
  | 'setTitle'
  | 'showMenu'
> & {
  grantDroppedPath(path: string): ReturnType<Api['pathForDroppedFile']>
}

/** Pushed from main to the renderer. */
export interface MainEvents {
  'file-changed': Parameters<Parameters<Api['onFileChanged']>[0]>[0]
  'tree-changed': Parameters<Parameters<Api['onTreeChanged']>[0]>[0]
  dictation: DictationEvent
  command: Parameters<Parameters<Api['onCommand']>[0]>[0]
  'open-path': Parameters<Parameters<Api['onOpenPath']>[0]>[0]
  'before-close': null
}

/** Fire-and-forget messages from the renderer. */
export interface RendererMessages {
  'stop-dictation': null
  'cancel-dictation': null
  'close-window': null
  'close-ready': null
  'renderer-ready': null
  'show-menu': Parameters<Api['showMenu']>[0]
  'set-title': Parameters<Api['setTitle']>[0]
}
