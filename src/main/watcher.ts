import { watch, type FSWatcher } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import type { TreeNode } from '@shared/types'
import { isInside } from './paths'
import { buildTree, isIgnoredName } from './tree'

const FILE_DEBOUNCE_MS = 100
/** Some tools save by deleting and writing anew; only report a deletion that lasts. */
const DELETE_CONFIRM_MS = 400
const TREE_DEBOUNCE_MS = 200

export type FileEvent = { path: string; kind: 'changed' | 'deleted' }

interface Entry {
  path: string
  /** mtime the renderer knows about; null = missing; undefined = not looked at yet */
  mtimeMs: number | null | undefined
  /** bumped whenever mtimeMs is set from outside, to discard a check that is under way */
  version: number
  writing: number
  timer: NodeJS.Timeout | null
}

/**
 * Reports external changes of the open files. It watches parent directories, because saving by
 * rename replaces the file a direct watch would be attached to, and compares mtimes.
 */
export class FileWatcher {
  private entries = new Map<string, Entry>()
  private directories = new Map<string, FSWatcher>()
  private generation = 0
  /** last mtime handed to the renderer, so changes between reading and watching are not missed */
  private seen = new Map<string, number>()

  constructor(private readonly onEvent: (event: FileEvent) => void) {}

  isWatching(path: string): boolean {
    return this.entries.has(path)
  }

  async watch(paths: string[]): Promise<void> {
    const previous = this.entries
    this.entries = new Map()
    for (const path of paths) {
      this.entries.set(
        path,
        previous.get(path) ?? { path, mtimeMs: this.seen.get(path), version: 0, writing: 0, timer: null }
      )
    }
    for (const entry of previous.values()) {
      if (!this.entries.has(entry.path) && entry.timer) clearTimeout(entry.timer)
    }
    await this.updateDirectories()
    for (const entry of this.entries.values()) this.schedule(entry, 0)
  }

  /** Records what the renderer has just read. */
  noteRead(path: string, mtimeMs: number): void {
    this.seen.set(path, mtimeMs)
    const entry = this.entries.get(path)
    if (entry) {
      entry.mtimeMs = mtimeMs
      entry.version++
    }
  }

  /** Runs our own write, which returns the new mtime or null on failure, without reporting it. */
  async duringWrite<T>(path: string, write: () => Promise<T>, mtimeOf: (result: T) => number | null): Promise<T> {
    const entry = this.entries.get(path)
    if (entry) entry.writing++
    try {
      const result = await write()
      const mtimeMs = mtimeOf(result)
      if (mtimeMs !== null) this.noteRead(path, mtimeMs)
      return result
    } finally {
      if (entry) {
        entry.writing--
        this.schedule(entry)
      }
    }
  }

  /** Follows our own rename of a file or of a folder containing watched files. */
  async renamed(from: string, to: string): Promise<void> {
    const move = (path: string): string => (isInside(from, path) ? join(to, relative(from, path)) : path)
    for (const [path, mtimeMs] of [...this.seen]) if (isInside(from, path)) this.seen.set(move(path), mtimeMs)
    await this.watch([...this.entries.keys()].map(move))
  }

  /** Catches up after events may have been missed: network volumes, replaced directories. */
  async refresh(): Promise<void> {
    this.closeDirectories()
    await this.updateDirectories()
    for (const entry of this.entries.values()) this.schedule(entry, 0)
  }

  /** Windows cannot rename or delete a folder while something below it is watched. refresh() resumes. */
  release(): void {
    this.generation++
    this.closeDirectories()
  }

  close(): void {
    for (const entry of this.entries.values()) if (entry.timer) clearTimeout(entry.timer)
    this.entries.clear()
    this.generation++
    this.closeDirectories()
  }

  private closeDirectories(): void {
    for (const watcher of this.directories.values()) watcher.close()
    this.directories.clear()
  }

  private async updateDirectories(): Promise<void> {
    const generation = ++this.generation
    const wanted = new Set<string>()
    for (const path of [...this.entries.keys()]) {
      wanted.add(dirname(path))
      // A symlinked document changes where its target lives.
      const target = await realpath(path).catch(() => null)
      if (target) wanted.add(dirname(target))
    }
    if (generation !== this.generation) return
    for (const [dir, watcher] of this.directories) {
      if (!wanted.has(dir)) {
        watcher.close()
        this.directories.delete(dir)
      }
    }
    for (const dir of wanted) {
      if (this.directories.has(dir)) continue
      try {
        const watcher = watch(dir, () => {
          for (const entry of this.entries.values()) this.schedule(entry)
        })
        watcher.on('error', () => {
          watcher.close()
          if (this.directories.get(dir) === watcher) this.directories.delete(dir)
        })
        this.directories.set(dir, watcher)
      } catch {
        // Directory is gone; refresh() tries again.
      }
    }
  }

  private schedule(entry: Entry, delay = FILE_DEBOUNCE_MS): void {
    if (this.entries.get(entry.path) !== entry) return
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = null
      void this.check(entry, false)
    }, delay)
  }

  private async check(entry: Entry, confirmed: boolean): Promise<void> {
    if (entry.writing > 0) return
    const { version } = entry
    const mtimeMs = await stat(entry.path).then(
      (info) => info.mtimeMs,
      () => null
    )
    if (entry.version !== version || entry.writing > 0 || this.entries.get(entry.path) !== entry) return
    if (entry.mtimeMs === mtimeMs) return
    if (entry.mtimeMs === undefined) {
      entry.mtimeMs = mtimeMs
      return
    }
    if (mtimeMs === null && !confirmed) {
      if (entry.timer) return
      entry.timer = setTimeout(() => {
        entry.timer = null
        void this.check(entry, true)
      }, DELETE_CONFIRM_MS)
      return
    }
    entry.mtimeMs = mtimeMs
    this.onEvent({ path: entry.path, kind: mtimeMs === null ? 'deleted' : 'changed' })
  }
}

/** Keeps the Markdown tree of one folder up to date. */
export class FolderWatcher {
  tree: TreeNode
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | null = null
  private building = false
  private dirty = false
  private closed = false
  private lastDuration = 0

  constructor(
    readonly root: string,
    private readonly onChange: (tree: TreeNode) => void
  ) {
    this.tree = { name: '', path: root, children: [] }
  }

  /** Throws if the folder cannot be read. */
  async start(): Promise<TreeNode> {
    try {
      // Watching starts first so that nothing created during the initial scan is missed.
      this.watcher = watch(this.root, { recursive: true }, (_event, name) => {
        if (!name || !name.split(sep).some(isIgnoredName)) this.schedule()
      })
      this.watcher.on('error', () => this.watcher?.close())
      this.building = true
      this.tree = await buildTree(this.root)
      this.building = false
      if (this.dirty) this.schedule()
      return this.tree
    } catch (error) {
      this.close()
      throw error
    }
  }

  close(): void {
    this.closed = true
    this.watcher?.close()
    if (this.timer) clearTimeout(this.timer)
  }

  private schedule(): void {
    if (this.closed || this.timer) return
    if (this.building) {
      this.dirty = true
      return
    }
    // Not restarted by further events, so constant activity cannot starve it; slow scans get rest.
    this.timer = setTimeout(() => {
      this.timer = null
      void this.rebuild()
    }, Math.max(TREE_DEBOUNCE_MS, this.lastDuration * 2))
  }

  private async rebuild(): Promise<void> {
    this.building = true
    this.dirty = false
    const started = Date.now()
    const tree = await buildTree(this.root).catch(() => ({ ...this.tree, children: [] }))
    this.lastDuration = Date.now() - started
    this.building = false
    if (this.closed) return
    if (JSON.stringify(tree) !== JSON.stringify(this.tree)) {
      this.tree = tree
      this.onChange(tree)
    }
    if (this.dirty) this.schedule()
  }
}
