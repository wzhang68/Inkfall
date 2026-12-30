import { isWindowsPath } from '@shared/paths'
import { assetUrl } from '@shared/types'

/**
 * URL to load an image or video from, or null when it cannot be known (relative path in a document
 * that has not been saved).
 */
export function resolveAsset(src: string, docPath: string | null): string | null {
  const url = src.trim()
  if (!url) return null
  if (/^(?:https?|data|blob):/i.test(url)) return url
  if (url.startsWith('//')) return `https:${url}`

  const fileUrl = /^file:(?:\/\/(?:localhost)?)?(?=\/)/i.exec(url)
  if (/^[a-z][a-z0-9+.-]+:/i.test(url) && !fileUrl) return null
  let path = decodePath(stripQuery(fileUrl ? url.slice(fileUrl[0].length) : url))
  const windows = docPath !== null && isWindowsPath(docPath)
  if (windows) path = path.replace(/\\/g, '/')

  const drive = windows || docPath === null ? /^\/?([a-z]:)(\/.*)$/is.exec(path) : null
  if (drive) return assetUrl(drive[1] + normalizePath(drive[2]))
  if (docPath === null) return path.startsWith('/') ? assetUrl(normalizePath(path)) : null
  const doc = windows ? docPath.replace(/\\/g, '/') : docPath
  // "..", or a leading "/", must not lead from one drive or network share to another.
  const root = windows ? /^(?:[a-z]:|\/\/[^/]*\/[^/]*)/i.exec(doc)![0] : ''
  const folder = doc.slice(root.length, doc.lastIndexOf('/'))
  return assetUrl(root + normalizePath(path.startsWith('/') ? path : `${folder}/${path}`))
}

/** "?raw=true" and "#gh-dark-mode-only" are common on images copied from GitHub. */
function stripQuery(url: string): string {
  return url.replace(/[?#].*$/s, '')
}

/** Per escape sequence, so "100%.png" and "50%25%20off.png" both work. */
function decodePath(path: string): string {
  return path.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) => {
    try {
      return decodeURIComponent(escapes)
    } catch {
      return escapes
    }
  })
}

export function normalizePath(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  return `/${parts.join('/')}`
}
