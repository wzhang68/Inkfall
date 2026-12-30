import { readFile, rename } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import {
  DEFAULT_SETTINGS,
  type Eol,
  type Session,
  type SessionTab,
  type Settings,
  type ThemeMode,
  type ViewMode
} from '@shared/types'
import { atomicWrite } from './files'

/** A JSON file that is written atomically and whose content is validated when loaded. */
export class JsonStore<T> {
  private next: string | null = null
  private running: Promise<void> | null = null

  constructor(
    private readonly file: string,
    /** Turns whatever was parsed (undefined if there is nothing usable) into a valid value. */
    private readonly validate: (raw: unknown) => T
  ) {}

  async load(): Promise<T> {
    const text = await readFile(this.file, 'utf8').catch(() => null)
    if (text === null) return this.validate(undefined)
    try {
      return this.validate(JSON.parse(text))
    } catch {
      // Set aside instead of overwritten: a session file may hold unsaved text.
      await rename(this.file, `${this.file}.corrupt`).catch(() => {})
      return this.validate(undefined)
    }
  }

  /** Overlapping saves are merged; the promise resolves once this or a newer value is on disk. */
  save(value: T): Promise<void> {
    this.next = JSON.stringify(value)
    return (this.running ??= this.drain())
  }

  /** Resolves when nothing is being written any more. */
  idle(): Promise<void> {
    return this.running ?? Promise.resolve()
  }

  private async drain(): Promise<void> {
    try {
      while (this.next !== null) {
        const text = this.next
        this.next = null
        await atomicWrite(this.file, text)
      }
    } finally {
      this.running = null
    }
  }
}

type Raw = Record<string, unknown>

function record(raw: unknown): Raw {
  return typeof raw === 'object' && raw !== null ? (raw as Raw) : {}
}

function oneOf<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

function numberIn(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function absolutePath(value: unknown): string | null {
  return typeof value === 'string' && isAbsolute(value) && !value.includes('\0') ? value : null
}

/** Something like zh-CN or zh-Hans-CN (BCP 47). */
export function isLanguageTag(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,4}$/i.test(value)
}

export function validateSettings(raw: unknown, fallback: Settings = DEFAULT_SETTINGS): Settings {
  const r = record(raw)
  const folder = typeof r.imageFolder === 'string' ? r.imageFolder.trim() : null
  return {
    theme: oneOf<ThemeMode>(r.theme, ['system', 'light', 'dark'], fallback.theme),
    editorFontSize: numberIn(r.editorFontSize, 8, 48, fallback.editorFontSize),
    previewFontSize: numberIn(r.previewFontSize, 8, 48, fallback.previewFontSize),
    contentWidth: numberIn(r.contentWidth, 0, 10_000, fallback.contentWidth),
    lineNumbers: bool(r.lineNumbers, fallback.lineNumbers),
    typewriter: bool(r.typewriter, fallback.typewriter),
    spellcheck: bool(r.spellcheck, fallback.spellcheck),
    syncScroll: bool(r.syncScroll, fallback.syncScroll),
    autoSave: bool(r.autoSave, fallback.autoSave),
    imageFolder: folder !== null && !isAbsolute(folder) && !folder.includes('\0') ? folder : fallback.imageFolder,
    dictationLanguage: isLanguageTag(r.dictationLanguage) ? r.dictationLanguage : fallback.dictationLanguage,
    dictationCleanup: bool(r.dictationCleanup, fallback.dictationCleanup),
    wordGoal: Math.round(numberIn(r.wordGoal, 0, 10_000_000, fallback.wordGoal))
  }
}

/** Repairs a session; only tabs that are beyond repair are dropped. Null if there is none. */
export function validateSession(raw: unknown): Session | null {
  const r = record(raw)
  if (!Array.isArray(r.tabs)) return null
  const tabs = new Map<string, SessionTab>()
  for (const rawTab of r.tabs) {
    const t = record(rawTab)
    if (typeof t.id !== 'string' || !t.id || tabs.has(t.id)) continue
    const path = absolutePath(t.path)
    const draft = typeof t.draft === 'string' ? t.draft : null
    tabs.set(t.id, {
      id: t.id,
      path,
      name: typeof t.name === 'string' && t.name ? t.name : (path ? basename(path) : '未命名'),
      draft,
      eol: oneOf<Eol>(t.eol, ['\n', '\r\n'], '\n'),
      bom: bool(t.bom, false),
      mtimeMs: typeof t.mtimeMs === 'number' && Number.isFinite(t.mtimeMs) ? t.mtimeMs : null,
      cursor: Math.floor(numberIn(t.cursor, 0, Number.MAX_SAFE_INTEGER, 0))
    })
  }
  const ids = [...tabs.keys()]
  return {
    tabs: [...tabs.values()],
    activeId: oneOf<string | null>(r.activeId, ids, ids[0] ?? null),
    folder: absolutePath(r.folder),
    viewMode: oneOf<ViewMode>(r.viewMode, ['edit', 'split', 'read'], 'split'),
    sidebarVisible: bool(r.sidebarVisible, true),
    splitRatio: numberIn(r.splitRatio, 0, 1, 0.5)
  }
}

export interface StoredSession {
  session: Session | null
  /**
   * Session paths the renderer could access when it saved. Only these are granted again, so that
   * writing an arbitrary path into the session does not unlock it on the next launch.
   */
  granted: string[]
}

export function validateStoredSession(raw: unknown): StoredSession {
  const r = record(raw)
  return { session: validateSession(r.session), granted: pathList(r.granted) }
}

export function pathList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((path) => absolutePath(path) !== null) : []
}

const MAX_RECENT = 20

export function addRecent(recent: string[], path: string): string[] {
  return [path, ...recent.filter((other) => other !== path)].slice(0, MAX_RECENT)
}
