/** Absolute Windows path: drive or network share. Told from its shape, because "\" is an ordinary character elsewhere. */
export const isWindowsPath = (path: string): boolean => /^(?:[a-z]:[\\/]|\\\\)/i.test(path)

const separatorOf = (path: string): string => (isWindowsPath(path) ? '\\' : '/')

export const baseName = (path: string): string => path.slice(path.lastIndexOf(separatorOf(path)) + 1)

export function dirName(path: string): string {
  const separator = separatorOf(path)
  const dir = path.slice(0, path.lastIndexOf(separator))
  return dir === '' || /^[a-z]:$/i.test(dir) ? dir + separator : dir
}

export function isInside(path: string, dir: string): boolean {
  const separator = separatorOf(dir)
  return path === dir || path.startsWith(dir.endsWith(separator) ? dir : dir + separator)
}
