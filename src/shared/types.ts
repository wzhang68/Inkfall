/** Contract between main, preload and renderer. Paths are absolute, lines are 0-based. */

import type { Language } from './i18n'
import { isWindowsPath } from './paths'

export type ViewMode = 'edit' | 'split' | 'read'
export type ThemeMode = 'system' | 'light' | 'dark'

export interface Settings {
  /** of the interface */
  language: Language
  theme: ThemeMode
  /** px */
  editorFontSize: number
  /** px */
  previewFontSize: number
  /** max text column width in px; 0 = full width */
  contentWidth: number
  lineNumbers: boolean
  /** keep the line being written in the middle of the editor */
  typewriter: boolean
  spellcheck: boolean
  syncScroll: boolean
  /** save files that already have a path shortly after typing stops */
  autoSave: boolean
  /** folder, relative to the document, where pasted/dropped images are written */
  imageFolder: string
  /** BCP 47 tag of the speech recogniser */
  dictationLanguage: string
  /** remove filler words, fix spacing and turn spoken structure into Markdown */
  dictationCleanup: boolean
  /** words per document to aim for; 0 = no goal */
  wordGoal: number
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'en',
  theme: 'system',
  editorFontSize: 15,
  previewFontSize: 16,
  contentWidth: 820,
  lineNumbers: false,
  typewriter: false,
  spellcheck: false,
  syncScroll: true,
  autoSave: false,
  imageFolder: 'assets',
  dictationLanguage: 'en-US',
  dictationCleanup: true,
  wordGoal: 0
}

export type Eol = '\n' | '\r\n'

export interface FileData {
  path: string
  name: string
  /** always normalised to \n, without BOM */
  content: string
  /** original line ending and BOM, handed back on write so saving never rewrites them */
  eol: Eol
  bom: boolean
  mtimeMs: number
}

export type Result<T, E extends string = string> =
  | { ok: true; value: T }
  | { ok: false; error: E; message: string }

export type ReadError = 'not-found' | 'not-allowed' | 'too-large' | 'not-utf8' | 'io'
/** conflict: file changed on disk since expectedMtimeMs, or was deleted */
export type WriteError = 'conflict' | 'not-allowed' | 'io'

export interface WriteRequest {
  path: string
  content: string
  eol: Eol
  bom: boolean
  /** null = write unconditionally */
  expectedMtimeMs: number | null
}

export interface TreeNode {
  name: string
  path: string
  /** present for directories; only directories that (transitively) contain Markdown are listed */
  children?: TreeNode[]
}

export interface SearchHit {
  path: string
  line: number
  text: string
  /** match range inside text */
  start: number
  end: number
}

/** Restored on next launch, including unsaved text, so nothing is ever lost. */
export interface SessionTab {
  id: string
  path: string | null
  name: string
  /** unsaved text; null when identical to disk */
  draft: string | null
  eol: Eol
  bom: boolean
  /** mtime of the version the draft is based on */
  mtimeMs: number | null
  cursor: number
}
export interface Session {
  tabs: SessionTab[]
  activeId: string | null
  folder: string | null
  viewMode: ViewMode
  sidebarVisible: boolean
  /** editor share of the split view, 0..1 */
  splitRatio: number
}

/** Commands sent from the native menu to the renderer (and reused by toolbar/palette). */
export type AppCommand =
  | 'file.new' | 'file.open' | 'file.openFolder' | 'file.save' | 'file.saveAs' | 'file.closeTab'
  | 'file.exportHtml' | 'file.exportPdf' | 'file.copyRich' | 'file.reveal'
  | 'view.edit' | 'view.split' | 'view.read' | 'view.toggleSidebar' | 'view.focusMode' | 'view.typewriter' | 'view.wordCount'
  | 'view.zoomIn' | 'view.zoomOut' | 'view.zoomReset'
  | 'nav.quickOpen' | 'nav.commandPalette' | 'nav.searchFolder' | 'nav.nextTab' | 'nav.prevTab'
  | 'app.settings' | 'app.shortcuts' | 'app.dictate' | 'insert.diagram'
  | EditorCommand

export type EditorCommand =
  | 'edit.find' | 'edit.replace' | 'edit.undo' | 'edit.redo'
  | 'format.bold' | 'format.italic' | 'format.strike' | 'format.code' | 'format.link'
  | 'format.h1' | 'format.h2' | 'format.h3' | 'format.h4' | 'format.paragraph'
  | 'format.bulletList' | 'format.orderedList' | 'format.taskList' | 'format.quote'
  | 'insert.codeBlock' | 'insert.table' | 'insert.image' | 'insert.hr' | 'insert.math'
  | 'table.format'

export type DictationError = 'mic-denied' | 'speech-denied' | 'unavailable' | 'failed'
export type DictationEvent =
  /** microphone is open. onDevice false = audio goes to Apple's servers */
  | { type: 'listening'; onDevice: boolean }
  /** input loudness 0..1, about 20 times a second */
  | { type: 'level'; value: number }
  /** whole text recognised so far, replaces the previous partial */
  | { type: 'partial'; text: string }
  /** after stopDictation(); ends the session. Text may be empty */
  | { type: 'final'; text: string }
  /** ends the session */
  | { type: 'error'; error: DictationError; message: string }

export type Unsubscribe = () => void

/** window.api, exposed by the preload script. */
export interface Api {
  /** Shows the native open dialog. Chosen files become readable/writable. Empty array = cancelled. */
  openFileDialog(): Promise<string[]>
  openFolderDialog(): Promise<string | null>
  saveFileDialog(defaultName: string, defaultDir: string | null): Promise<string | null>
  /** Absolute path of a File from drag & drop; also grants access to it. */
  pathForDroppedFile(file: File): Promise<{ path: string; isDirectory: boolean } | null>

  readFile(path: string): Promise<Result<FileData, ReadError>>
  /** Atomic write (temp file + rename), preserving permissions and following symlinks. */
  writeFile(req: WriteRequest): Promise<Result<{ mtimeMs: number }, WriteError>>
  /** Replaces the set of watched open files. Own writes do not produce events. */
  watchFiles(paths: string[]): Promise<void>
  onFileChanged(cb: (e: { path: string; kind: 'changed' | 'deleted' }) => void): Unsubscribe

  /** Sets the workspace folder (null closes it), grants access and starts watching it. */
  openFolder(path: string | null): Promise<Result<TreeNode, 'not-found' | 'not-allowed' | 'io'>>
  onTreeChanged(cb: (tree: TreeNode) => void): Unsubscribe
  /** Case-insensitive literal search in the workspace's Markdown files; capped at 500 hits. */
  searchFolder(query: string): Promise<SearchHit[]>
  createFile(dir: string, name: string): Promise<Result<string, 'exists' | 'invalid-name' | 'not-allowed' | 'io'>>
  rename(path: string, newName: string): Promise<Result<string, 'exists' | 'invalid-name' | 'not-allowed' | 'io'>>
  /** Moves to the system trash. */
  trash(path: string): Promise<Result<null, 'not-allowed' | 'io'>>

  /**
   * Writes an image next to a document and returns the Markdown-ready relative path
   * (forward slashes, percent-encoded). Never overwrites; picks a free name.
   */
  saveImage(req: { docPath: string; folder: string; suggestedName: string; data: ArrayBuffer }): Promise<Result<string, 'not-allowed' | 'io'>>

  /** Shows a save dialog and writes. value null = cancelled. html is a complete document. */
  exportHtml(html: string, defaultName: string): Promise<Result<string | null, 'io'>>
  exportPdf(html: string, defaultName: string): Promise<Result<string | null, 'io'>>

  /** http(s)/mailto only; anything else is ignored. */
  openExternal(url: string): Promise<void>
  /**
   * Resolves a relative link of a document. If it is an existing Markdown file, grants access
   * and returns its path; other existing files are revealed in Finder and null is returned.
   */
  resolveLink(docPath: string, href: string): Promise<{ path: string; hash: string } | null>
  revealInFinder(path: string): Promise<void>

  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  /** Session files and folder are granted access again. */
  loadSession(): Promise<Session | null>
  saveSession(session: Session): Promise<void>
  getRecentFiles(): Promise<string[]>

  /** Native message box. Returns the index of the clicked button. */
  confirm(opts: { message: string; detail?: string; buttons: string[]; cancelId: number; danger?: boolean }): Promise<number>

  /** Starts a session with Apple's speech recogniser; asks for permission the first time. Replaces a running session. */
  startDictation(language: string): Promise<void>
  /** Stops listening; a 'final' or 'error' event follows. */
  stopDictation(): void
  /** Ends the session without further events. */
  cancelDictation(): void
  onDictation(cb: (e: DictationEvent) => void): Unsubscribe
  openPrivacySettings(pane: 'microphone' | 'speech'): Promise<void>

  onCommand(cb: (cmd: AppCommand) => void): Unsubscribe
  /** Finder "open with", dock drop, CLI argument, recent menu. Queued until rendererReady(). */
  onOpenPath(cb: (e: { path: string; isDirectory: boolean }) => void): Unsubscribe
  /** Window is closing/app quitting: flush the session, then call closeReady(). */
  onBeforeClose(cb: () => void): Unsubscribe
  closeReady(): void
  /** Call once all listeners are attached. */
  rendererReady(): void
  /** Opens the application menu at a point of the window; on Windows it has no menu bar of its own. */
  showMenu(at: { x: number; y: number }): void
  /** Updates window title, represented file and the "edited" dot. */
  setTitle(opts: { title: string; path: string | null; dirty: boolean }): void
}

/**
 * Local images in the preview are served by a custom protocol:
 *   md-asset://local/<encodeURIComponent of each segment of the absolute path>
 * Main only serves image/video/audio extensions.
 */
export const ASSET_SCHEME = 'md-asset'
export function assetUrl(absPath: string): string {
  // C:\a.png becomes /C:/a.png and \\server\share\a.png becomes //server/share/a.png.
  const path = isWindowsPath(absPath) ? absPath.replace(/\\/g, '/').replace(/^(?=[a-z]:)/i, '/') : absPath
  return `${ASSET_SCHEME}://local${path.split('/').map(encodeURIComponent).join('/')}`
}
