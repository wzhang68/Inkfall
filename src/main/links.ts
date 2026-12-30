import { stat } from 'node:fs/promises'
import { dirname, join, parse, resolve } from 'node:path'
import { isInside, isMarkdown } from './paths'

export interface LinkTarget {
  path: string
  /** decoded, without the leading # */
  hash: string
  isMarkdown: boolean
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * Finds the existing file or folder a document link points to. "/x" is tried relative to the
 * workspace folder first, as documentation repositories use it, and "note" also matches note.md.
 */
export async function findLinkTarget(docPath: string, href: string, workspace: string | null): Promise<LinkTarget | null> {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return null
  const hashAt = href.indexOf('#')
  const hash = hashAt < 0 ? '' : decode(href.slice(hashAt + 1))
  const link = hashAt < 0 ? href : href.slice(0, hashAt)
  if (!link) return { path: docPath, hash, isMarkdown: true }

  const spellings = new Set([decode(link), link, decode(link.replace(/\?.*$/, ''))])
  for (const spelling of spellings) {
    if (!spelling || spelling.includes('\0')) continue
    const bases = [resolve(dirname(docPath), spelling)]
    if (spelling.startsWith('/') && workspace) bases.unshift(join(workspace, spelling))
    for (const base of bases) {
      // Merely looking at \\server\share signs in to that server, so a document cannot make us do it.
      if (base.startsWith('\\\\') && !isInside(parse(docPath).root, base)) continue
      for (const path of [base, `${base}.md`]) {
        const info = await stat(path).catch(() => null)
        if (info) return { path, hash, isMarkdown: info.isFile() && isMarkdown(path) }
      }
    }
  }
  return null
}
