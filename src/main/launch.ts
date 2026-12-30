import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { isMarkdown } from './paths'

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Markdown files and folders in a command line. Unpackaged, argv also holds Electron's own
 * arguments and the app directory, which is passed as appPath and skipped.
 */
export function pathsFromArgv(argv: string[], cwd: string, appPath: string | null): string[] {
  return argv
    .slice(1)
    .filter((arg) => arg && !arg.startsWith('-'))
    .map((arg) => resolve(cwd, arg))
    .filter((path) => path !== appPath && (isMarkdown(path) || isDirectory(path)))
}
