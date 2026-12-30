import { copyFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** The session comes first: it may hold unsaved text, and its presence marks the move as done. */
const FILES = ['session.json', 'settings.json', 'recent.json', 'window.json']

/**
 * The app used to be called MD Viewer. The first start under the new name copies what was kept
 * under the old one; the old folder stays as it is. Never replaces anything in `to`.
 * Returns whether there was anything to copy.
 */
export function adoptOldData(from: string, to: string): boolean {
  let adopted = false
  if (FILES.some((name) => existsSync(join(to, name)))) return adopted
  for (const name of FILES) {
    if (!existsSync(join(from, name))) continue
    try {
      mkdirSync(to, { recursive: true })
      const partial = join(to, `${name}.partial`)
      copyFileSync(join(from, name), partial)
      renameSync(partial, join(to, name))
      adopted = true
    } catch (error) {
      // The app must start without the old data too.
      console.error(`Could not copy ${name}`, error)
    }
  }
  return adopted
}

/** Publication of 0.6.0, the first version with a choice of languages. */
const LANGUAGES_SINCE = Date.UTC(2026, 11, 30, 9, 37)

/**
 * Whether this computer already had the app when it was still Chinese only. Up to 0.6.0 the
 * settings were first written when one was changed, so their absence does not mean a new user.
 */
export function isFromBeforeLanguages(userData: string): boolean {
  try {
    return statSync(userData).birthtimeMs < LANGUAGES_SINCE
  } catch {
    return false
  }
}
