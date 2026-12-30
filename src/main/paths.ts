import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { t } from '@shared/i18n'

export const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx']

export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  apng: 'image/apng',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml'
}

const AV_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg'
}

export const MEDIA_TYPES: Record<string, string> = { ...IMAGE_TYPES, ...AV_TYPES }

/** Lower-case extension without the dot. */
export function extensionOf(path: string): string {
  return extname(path).slice(1).toLowerCase()
}

export function isMarkdown(path: string): boolean {
  return MARKDOWN_EXTENSIONS.includes(extensionOf(path))
}

/** True when child is parent itself or lies below it. Purely lexical: pass real paths. */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/**
 * Validates and normalises a path received over IPC, so that every later check and file
 * operation sees the same `..`-free string.
 */
export function cleanPath(path: unknown): string {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new TypeError('Expected an absolute path')
  }
  return resolve(path)
}

/** Names that open a device instead of a file, with any extension. */
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i

/** Turns a suggested name into one the file system accepts. */
export function safeName(name: string, windows = process.platform === 'win32'): string {
  const safe = name.replace(/[/:\\\u0000-\u001f\u007f]/g, '-')
  if (!windows) return safe
  return safe.replace(/[<>"|?*]/g, '-').replace(/[. ]+$/, '').replace(WINDOWS_DEVICE, '_$&')
}

/** Null when the name is fine, otherwise the reason (shown to the user). */
export function invalidNameReason(name: string, windows = process.platform === 'win32'): string | null {
  if (!name) return t('name.empty')
  if (name.startsWith('.')) return t('name.dot')
  if (/[/:\\\u0000-\u001f\u007f]/.test(name)) return t('name.chars')
  if (windows) {
    if (/[<>"|?*]/.test(name)) return t('name.windowsChars')
    if (/[. ]$/.test(name)) return t('name.windowsEnd')
    if (WINDOWS_DEVICE.test(name)) return t('name.windowsReserved')
  }
  if (Buffer.byteLength(name) > 255) return t('io.ENAMETOOLONG')
  return null
}
