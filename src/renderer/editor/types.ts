import type { EditorCommand, Settings } from '@shared/types'

export type EditorSettings = Pick<Settings, 'editorFontSize' | 'contentWidth' | 'lineNumbers' | 'typewriter' | 'spellcheck'>

export interface CursorInfo {
  /** 1-based for display */
  line: number
  column: number
  /** document offset */
  offset: number
  selectedText: string
}

export interface EditorCallbacks {
  /** User or programmatic change of the ACTIVE document (not fired by openDoc/switchTo/replaceContent with silent). */
  onChange(id: string, content: string): void
  onCursor(info: CursorInfo): void
  /** Fires while the user scrolls the editor, not after scrollToLine(). Fractional 0-based line at the top. */
  onScroll(topLine: number): void
  /**
   * Pasted or dropped image files. Resolves to the Markdown path to insert, or null to insert nothing.
   */
  onImage(file: File): Promise<string | null>
  /** Cmd+click on a link */
  onOpenLink(href: string): void
}

/** One CodeMirror view; one EditorState per open document so undo history, selection and scroll survive tab switches. */
export interface EditorHandle {
  openDoc(id: string, content: string, cursor?: number): void
  closeDoc(id: string): void
  /** null shows an empty, read-only editor */
  switchTo(id: string | null): void
  getContent(id: string): string
  /** Offset of the cursor in any open doc */
  getCursor(id: string): number
  /** Applies as a minimal diff so cursor and undo survive. Used for reload from disk and task toggles. */
  replaceContent(id: string, content: string, opts?: { silent?: boolean }): void
  /**
   * Replaces the main selection of any open doc (dictation result, may be multi-line), puts the cursor after it,
   * as one undo step. Fires onChange with that doc's id. Scrolls into view when the doc is active.
   */
  insertText(id: string, text: string): void
  exec(cmd: EditorCommand): void
  /** Scrolls without firing onScroll. Fractional 0-based line. */
  scrollToLine(line: number): void
  getTopLine(): number
  /** Moves the cursor (0-based line), centers it, focuses, and briefly highlights the line. */
  revealLine(line: number, range?: { start: number; end: number }): void
  updateSettings(s: EditorSettings): void
  setDark(dark: boolean): void
  focus(): void
  /** Re-measure after the pane was hidden or resized. */
  refresh(): void
  destroy(): void
}

export type CreateEditor = (parent: HTMLElement, settings: EditorSettings, callbacks: EditorCallbacks) => EditorHandle
