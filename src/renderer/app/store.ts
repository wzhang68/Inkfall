import { useSyncExternalStore } from 'react'
import { DEFAULT_SETTINGS, type Eol, type SearchHit, type Settings, type TreeNode, type ViewMode } from '@shared/types'
import type { Diagram } from '../diagram/model'
import type { CursorInfo } from '../editor/types'
import type { DocStats, OutlineItem } from '../preview/types'

export interface Doc {
  id: string
  path: string | null
  name: string
  eol: Eol
  bom: boolean
  /** mtime of the disk version `saved` came from */
  mtimeMs: number | null
  /** text as last read from or written to disk */
  saved: string
  dirty: boolean
  disk: 'ok' | 'changed' | 'deleted'
}

export type Overlay = 'quickOpen' | 'palette' | 'settings' | 'shortcuts'
export type SidebarTab = 'files' | 'outline' | 'search'

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
  action?: { label: string; run: () => void }
}

export interface DictationState {
  phase: 'starting' | 'listening' | 'finishing'
  /** the doc that was active at the start receives the text */
  docId: string
  /** hold = ends when the key is released */
  mode: 'hold' | 'toggle'
  level: number
  text: string
  onDevice: boolean
}

export interface DiagramState {
  docId: string
  initial: Diagram
  /** body and place of the block being edited; null = a new diagram */
  original: { body: string; line: number } | null
}

export interface State {
  ready: boolean
  docs: Doc[]
  activeId: string | null
  folder: string | null
  tree: TreeNode | null
  recent: string[]
  viewMode: ViewMode
  sidebarVisible: boolean
  sidebarTab: SidebarTab
  splitRatio: number
  focusMode: boolean
  settings: Settings
  dark: boolean
  overlay: Overlay | null
  previewFind: boolean
  outline: OutlineItem[]
  /** 0-based source line at the top of the visible pane, for the outline highlight */
  topLine: number
  counts: DocStats
  statsOpen: boolean
  cursor: CursorInfo | null
  search: { query: string; hits: SearchHit[]; busy: boolean }
  dictation: DictationState | null
  diagram: DiagramState | null
  toasts: Toast[]
}

export const initialState: State = {
  ready: false,
  docs: [],
  activeId: null,
  folder: null,
  tree: null,
  recent: [],
  viewMode: 'split',
  sidebarVisible: true,
  sidebarTab: 'files',
  splitRatio: 0.5,
  focusMode: false,
  settings: DEFAULT_SETTINGS,
  dark: false,
  overlay: null,
  previewFind: false,
  outline: [],
  topLine: 0,
  counts: { words: 0, withPunctuation: 0, cjk: 0, latin: 0, chars: 0, paragraphs: 0, minutes: 0 },
  statsOpen: false,
  cursor: null,
  search: { query: '', hits: [], busy: false },
  dictation: null,
  diagram: null,
  toasts: []
}

export class Store {
  private state: State = initialState
  private listeners = new Set<() => void>()

  get = (): State => this.state

  set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
}

export const store = new Store()

/** The selector must return a stable reference or a primitive. */
export function useApp<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()))
}
