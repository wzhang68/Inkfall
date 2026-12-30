import type { Token } from 'markdown-it'

const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
/** Never have a closing tag, or may leave it out. */
const UNPAIRED = new Set(
  'area base br col embed hr img input link meta param source track wbr p li dt dd tr td th thead tbody tfoot option colgroup'.split(' ')
)

interface Range {
  tokens: Token[]
  start: number
  end: number
}

/**
 * "<details>", blank line, Markdown, blank line, "</details>" is three blocks to the parser but one
 * element on the page. Joins blocks from an HTML start tag to the block with its end tag. A tag that
 * is never closed joins nothing, so typing "<div>" does not swallow the rest of the document.
 */
export function mergeOpenHtml<T extends Range>(groups: T[]): T[] {
  const open: { tag: string; group: number }[] = []
  const openCount = new Map<string, number>()
  const count = (tag: string, change: number) => openCount.set(tag, (openCount.get(tag) ?? 0) + change)
  /** joinTo[i]: last group that belongs together with group i */
  const joinTo = new Map<number, number>()

  groups.forEach(({ tokens }, group) => {
    if (tokens[0]!.type !== 'html_block') return
    for (const [, slash, name, rest] of tokens[0]!.content.matchAll(TAG)) {
      const tag = name?.toLowerCase()
      if (!tag || UNPAIRED.has(tag) || rest!.endsWith('/')) continue
      if (!slash) {
        open.push({ tag, group })
        count(tag, 1)
      } else if (openCount.get(tag)) {
        let top = open.pop()!
        count(top.tag, -1)
        while (top.tag !== tag) {
          top = open.pop()!
          count(top.tag, -1)
        }
        joinTo.set(top.group, group)
      }
    }
  })
  if (joinTo.size === 0) return groups

  const merged: T[] = []
  for (let i = 0; i < groups.length; i++) {
    let last = i
    for (let j = i; j <= last; j++) last = Math.max(last, joinTo.get(j) ?? j)
    const parts = groups.slice(i, last + 1)
    merged.push(last === i ? groups[i]! : { ...groups[i]!, tokens: parts.flatMap((part) => part.tokens), end: parts.at(-1)!.end })
    i = last
  }
  return merged
}

const PHRASING = new Set('b i u s em strong kbd sub sup mark small code del ins span q var samp abbr'.split(' '))

/** True for HTML like "<kbd>⌘</kbd>" or "<br>" that cannot affect anything after its block. */
export function isSelfContained(tokens: Token[]): boolean {
  for (const token of tokens) {
    if (token.type === 'html_block') return false
    const open: string[] = []
    for (const child of token.children ?? []) {
      if (child.type !== 'html_inline') continue
      const match = /^<(\/?)([a-z]+)\s*\/?>$/i.exec(child.content)
      const tag = match?.[2]!.toLowerCase()
      if (tag === 'br' || tag === 'wbr') continue
      if (!tag || !PHRASING.has(tag)) return false
      if (!match![1]) open.push(tag)
      else if (open.pop() !== tag) return false
    }
    if (open.length > 0) return false
  }
  return true
}
