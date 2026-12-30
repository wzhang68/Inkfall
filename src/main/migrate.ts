import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

/** The session comes first: it may hold unsaved text, and its presence marks the move as done. */
const FILES = ['session.json', 'settings.json', 'recent.json', 'window.json']

/**
 * The app used to be called MD Viewer. The first start under the new name copies what was kept
 * under the old one; the old folder stays as it is. Never replaces anything in `to`.
 */
export function adoptOldData(from: string, to: string): void {
  if (FILES.some((name) => existsSync(join(to, name)))) return
  for (const name of FILES) {
    if (!existsSync(join(from, name))) continue
    try {
      mkdirSync(to, { recursive: true })
      const partial = join(to, `${name}.partial`)
      copyFileSync(join(from, name), partial)
      renameSync(partial, join(to, name))
    } catch (error) {
      // The app must start without the old data too.
      console.error(`Could not copy ${name}`, error)
    }
  }
}
