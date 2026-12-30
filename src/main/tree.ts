import type { Dirent } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SearchHit, TreeNode } from '@shared/types'
import { decodeText, MAX_FILE_SIZE } from './files'
import { isInside, isMarkdown } from './paths'

const MAX_DIRECTORIES = 20_000
const MAX_FILES = 20_000
const PARALLEL_READDIR = 32
const PARALLEL_READS = 8
const MAX_HITS = 500
const MAX_HIT_TEXT = 400

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

/** Hidden entries (including our own temp files) and node_modules are never shown or searched. */
export function isIgnoredName(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules' || name === '$RECYCLE.BIN'
}

type Directory = TreeNode & { children: TreeNode[] }

/**
 * Lists the Markdown files below root. Symlinked directories are not followed: inside the root
 * they would only repeat content (or loop), outside it their files may not be accessed anyway.
 * Very large folders are cut off, deepest levels first. Throws if root itself cannot be read.
 */
export async function buildTree(root: string): Promise<TreeNode> {
  const realRoot = await realpath(root)
  const rootNode: Directory = { name: basename(root) || root, path: root, children: [] }
  let directories = 1
  let files = 0

  const visit = async (dir: Directory, entries: Dirent[]): Promise<Directory[]> => {
    const subdirectories: Directory[] = []
    for (const entry of entries) {
      if (isIgnoredName(entry.name)) continue
      const node: TreeNode = { name: entry.name, path: join(dir.path, entry.name) }
      if (entry.isDirectory()) {
        if (directories++ >= MAX_DIRECTORIES) continue
        const child = { ...node, children: [] }
        dir.children.push(child)
        subdirectories.push(child)
      } else if (isMarkdown(entry.name) && (entry.isFile() || (await isReadableLink(entry, node.path, realRoot)))) {
        if (files++ < MAX_FILES) dir.children.push(node)
      }
    }
    return subdirectories
  }

  let level = await visit(rootNode, await readdir(root, { withFileTypes: true }))
  while (level.length > 0) {
    const next: Directory[] = []
    for (let i = 0; i < level.length; i += PARALLEL_READDIR) {
      const batch = level.slice(i, i + PARALLEL_READDIR)
      const found = await Promise.all(
        // Unreadable subfolders are left out rather than failing the whole tree.
        batch.map(async (dir) => visit(dir, await readdir(dir.path, { withFileTypes: true }).catch(() => [])))
      )
      for (const subdirectories of found) next.push(...subdirectories)
    }
    level = next
  }
  tidy(rootNode)
  return rootNode
}

async function isReadableLink(entry: Dirent, path: string, realRoot: string): Promise<boolean> {
  if (!entry.isSymbolicLink()) return false
  try {
    const target = await realpath(path)
    return isMarkdown(target) && isInside(realRoot, target) && (await stat(target)).isFile()
  } catch {
    return false
  }
}

/** Drops directories without Markdown and sorts, directories first. */
function tidy(dir: Directory): void {
  dir.children = dir.children.filter((node) => {
    if (!node.children) return true
    tidy(node as Directory)
    return node.children.length > 0
  })
  dir.children.sort(
    (a, b) =>
      Number(!a.children) - Number(!b.children) ||
      collator.compare(a.name, b.name) ||
      (a.name < b.name ? -1 : 1)
  )
}

function* filesOf(node: TreeNode): Generator<string> {
  if (!node.children) yield node.path
  else for (const child of node.children) yield* filesOf(child)
}

/** Case-insensitive literal search. An aborted search returns what it has. */
export async function searchTree(tree: TreeNode, query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  if (!query || /[\r\n]/.test(query)) return []
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu')
  const paths = [...filesOf(tree)]
  const hits: SearchHit[] = []
  for (let i = 0; i < paths.length && !signal?.aborted; i += PARALLEL_READS) {
    const batch = await Promise.all(paths.slice(i, i + PARALLEL_READS).map((path) => searchFile(path, pattern)))
    for (const found of batch) {
      hits.push(...found.slice(0, MAX_HITS - hits.length))
      if (hits.length >= MAX_HITS) return hits
    }
  }
  return hits
}

async function searchFile(path: string, pattern: RegExp): Promise<SearchHit[]> {
  let content: string
  try {
    if ((await stat(path)).size > MAX_FILE_SIZE) return []
    content = decodeText(await readFile(path)).content
  } catch {
    return []
  }
  const hits: SearchHit[] = []
  for (const [line, text] of content.split('\n').entries()) {
    for (const match of text.matchAll(pattern)) {
      hits.push(toHit(path, line, text, match.index, match.index + match[0].length))
      if (hits.length >= MAX_HITS) return hits
    }
  }
  return hits
}

/** Long lines (embedded base64 images) are cut to a window around the match. */
function toHit(path: string, line: number, text: string, start: number, end: number): SearchHit {
  if (text.length <= MAX_HIT_TEXT) return { path, line, text, start, end }
  const from = Math.max(0, start - 80)
  const to = Math.max(end, from + MAX_HIT_TEXT)
  return { path, line, text: text.slice(from, to), start: start - from, end: end - from }
}
