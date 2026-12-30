import { stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { isInside } from './paths'
import { addRecent, type JsonStore } from './store'

export class RecentFiles {
  private paths: string[] = []

  constructor(
    private readonly store: JsonStore<string[]>,
    /** called with the initial and every later list */
    private readonly onChange: (paths: string[]) => void
  ) {}

  async load(): Promise<string[]> {
    this.paths = await this.store.load()
    this.onChange(this.paths)
    return this.paths
  }

  /** Files that are missing right now are left out, but kept: their volume may come back. */
  async existing(): Promise<string[]> {
    const found = await Promise.all(this.paths.map((path) => stat(path).then((info) => info.isFile(), () => false)))
    return this.paths.filter((_, i) => found[i])
  }

  add(path: string): void {
    this.update(addRecent(this.paths, path))
  }

  rename(from: string, to: string): void {
    this.update(this.paths.map((path) => (isInside(from, path) ? join(to, relative(from, path)) : path)))
  }

  remove(removed: string): void {
    this.update(this.paths.filter((path) => !isInside(removed, path)))
  }

  clear(): void {
    this.update([])
  }

  idle(): Promise<void> {
    return this.store.idle()
  }

  private update(paths: string[]): void {
    this.paths = paths
    this.onChange(paths)
    this.store.save(paths).catch((error) => console.error('Cannot save recent files', error))
  }
}
