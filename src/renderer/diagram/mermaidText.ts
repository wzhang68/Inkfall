import { t } from '@shared/i18n'
import type { Diagram, DiagramEdge, DiagramNode, Direction, EdgeStyle, Shape } from './model'
import { drawnDirection } from './model'
import { autoLayout } from './layout'

const BRACKETS: Record<Shape, [string, string]> = {
  circle: ['((', '))'],
  stadium: ['([', '])'],
  cylinder: ['[(', ')]'],
  rect: ['[', ']'],
  round: ['(', ')'],
  diamond: ['{', '}']
}
const ARROWS: Record<EdgeStyle, string> = { arrow: '-->', line: '---', dotted: '-.->', thick: '==>' }

// ---------------------------------------------------------------- writing

/** Letters, digits and a few harmless marks need no quotes. A bare "end" would break Mermaid's parser. */
const PLAIN = /^(?!end$)[\p{L}\p{N}_，。？！：、]+(?: [\p{L}\p{N}_，。？！：、]+)*$/iu

function label(text: string): string {
  const t = text.trim()
  if (PLAIN.test(t)) return t
  const escaped = t
    .replaceAll('&', '#amp;').replaceAll('"', '#quot;').replaceAll('<', '#lt;').replaceAll('>', '#gt;')
    // A # that is not one of the entities just written
    .replace(/#(?!(?:amp|quot|lt|gt);)/g, '#35;')
    .replaceAll('\n', '<br>')
  return `"${escaped || ' '}"`
}

export function toMermaid(d: Diagram): string {
  const direction = d.direction ?? drawnDirection(d)
  // Mermaid places siblings in the order they are mentioned, so mention them as they were drawn.
  const horizontal = direction === 'LR' || direction === 'RL'
  const sign = direction === 'BT' || direction === 'RL' ? -1 : 1
  const rank = (n: DiagramNode): [number, number] => (horizontal ? [n.x * sign, n.y] : [n.y * sign, n.x])
  const nodes = d.nodes.toSorted((a, b) => {
    const [a1, a2] = rank(a)
    const [b1, b2] = rank(b)
    // Roughly the same row
    return Math.abs(a1 - b1) > 40 ? a1 - b1 : a2 - b2
  })
  const order = new Map(nodes.map((n, i) => [n.id, i]))
  const edges = d.edges.toSorted((a, b) => order.get(a.from)! - order.get(b.from)! || order.get(a.to)! - order.get(b.to)!)

  const lines = [`flowchart ${direction}`]
  for (const n of nodes) {
    const [open, close] = BRACKETS[n.shape]
    lines.push(`  ${n.id}${open}${label(n.text)}${close}`)
  }
  for (const e of edges) lines.push(`  ${e.from} ${ARROWS[e.style]}${e.text.trim() ? `|${label(e.text)}|` : ''} ${e.to}`)
  for (const x of d.extras) {
    // A style for a deleted node would bring the node back.
    const target = /^(?:style|click)\s+([\w-]+)/.exec(x)?.[1]
    if (!target || order.has(target)) lines.push(`  ${x}`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------- reading

export class UnsupportedDiagram extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', nbsp: ' ' }

function unlabel(raw: string): string {
  const t = raw.trim()
  const inner = t.startsWith('"') && t.endsWith('"') && t.length > 1 ? t.slice(1, -1) : t
  return inner
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/#(\w+);/g, (all, name: string) => ENTITIES[name] ?? (/^\d+$/.test(name) ? String.fromCodePoint(Number(name)) : all))
    .trim()
}

/** Longest openings first; "[/" and the like are recognised only to be refused. */
const OPENINGS: [string, string, Shape | null][] = [
  ['(((', ')))', null], ['((', '))', 'circle'], ['([', '])', 'stadium'], ['[(', ')]', 'cylinder'], ['[[', ']]', null],
  ['{{', '}}', null], ['[/', ']', null], ['[\\', ']', null], ['[', ']', 'rect'], ['(', ')', 'round'], ['{', '}', 'diamond']
]

const LINKS: [RegExp, EdgeStyle][] = [
  [/^-{2,}>/, 'arrow'], [/^-{3,}(?![>xo-])/, 'line'], [/^-\.+->/, 'dotted'], [/^={2,}>/, 'thick']
]
/** A -- text --> B and the dotted and thick forms */
const TEXT_LINKS: [RegExp, EdgeStyle][] = [
  [/^--\s+(.+?)\s+-{2,}>/, 'arrow'], [/^--\s+(.+?)\s+-{3,}(?![>xo-])/, 'line'], [/^-\.\s+(.+?)\s+\.+->/, 'dotted'], [/^==\s+(.+?)\s+={2,}>/, 'thick']
]

/**
 * Reads the flowcharts this tool can show. Anything it could not write back exactly is refused, so
 * that editing a diagram never silently drops a part of it.
 */
export function fromMermaid(source: string): Diagram {
  const nodes = new Map<string, DiagramNode>()
  const edges: DiagramEdge[] = []
  const extras: string[] = []
  let direction: Direction | null = null

  source.split('\n').forEach((raw, i) => {
    const line = raw.trim()
    const refuse = (what: string): never => {
      throw new UnsupportedDiagram(t('mm.line', { line: String(i + 1), what }))
    }
    if (!line) return
    if (line.startsWith('%%')) {
      if (line.startsWith('%%{')) refuse(t('mm.directive'))
      extras.push(line)
      return
    }
    if (!direction) {
      const head = /^(?:flowchart|graph)(?:\s+(TB|TD|BT|LR|RL))?\s*;?$/.exec(line)
      if (!head) return refuse(t('mm.onlyFlowchart'))
      direction = head[1] === 'TB' || !head[1] ? 'TD' : (head[1] as Direction)
      return
    }
    if (/^(?:style|classDef|class|click)\s/.test(line)) {
      extras.push(line)
      return
    }
    if (/^(?:subgraph\b|end$|direction\s|linkStyle\s)/.test(line)) refuse(t('mm.unsupported', { text: line.split(/\s/)[0] }))
    parseStatement(line.replace(/;$/, ''), refuse)
  })
  if (!direction) throw new UnsupportedDiagram(t('mm.empty'))

  function parseStatement(line: string, refuse: (what: string) => never): void {
    let rest = line
    const eat = (n: number): void => {
      rest = rest.slice(n).trimStart()
    }

    const node = (): string => {
      const id = /^[\p{L}\p{N}_]+(?:-(?![-.])[\p{L}\p{N}_]+)*/u.exec(rest)?.[0] ?? refuse(t('mm.unclear', { text: rest.slice(0, 20) }))
      rest = rest.slice(id.length)
      const opening = OPENINGS.find(([open]) => rest.startsWith(open))
      if (!opening) {
        if (!nodes.has(id)) nodes.set(id, { id, shape: 'rect', text: id, x: 0, y: 0 })
      } else {
        const [open, close, shape] = opening
        if (!shape) return refuse(t('mm.shape'))
        const quoted = /^\s*"[^"]*"\s*/.exec(rest.slice(open.length))?.[0]
        const end = quoted ? open.length + quoted.length : rest.indexOf(close, open.length)
        if (end < 0 || !rest.startsWith(close, end)) return refuse(t('mm.brackets'))
        const text = unlabel(rest.slice(open.length, end))
        const known = nodes.get(id)
        if (known) Object.assign(known, { shape, text })
        else nodes.set(id, { id, shape, text, x: 0, y: 0 })
        rest = rest.slice(end + close.length)
      }
      if (/^(?::::|@\{)/.test(rest)) refuse(t('mm.syntax'))
      rest = rest.trimStart()
      return id
    }
    const group = (): string[] => {
      const ids = [node()]
      while (rest.startsWith('&')) {
        eat(1)
        ids.push(node())
      }
      return ids
    }
    const link = (): { style: EdgeStyle; text: string } => {
      for (const [re, style] of TEXT_LINKS) {
        const m = re.exec(rest)
        // "A --> B" also starts with "--", but not followed by a space.
        if (m) {
          eat(m[0].length)
          return { style, text: unlabel(m[1]) }
        }
      }
      for (const [re, style] of LINKS) {
        const m = re.exec(rest)
        if (!m) continue
        eat(m[0].length)
        const text = /^\|\s*("[^"]*"|[^|]*)\s*\|/.exec(rest)
        if (text) eat(text[0].length)
        return { style, text: text ? unlabel(text[1]) : '' }
      }
      return refuse(t('mm.unsupported', { text: rest.slice(0, 12) }))
    }

    let from = group()
    while (rest) {
      const { style, text } = link()
      const to = group()
      for (const a of from) for (const b of to) edges.push({ id: `e${edges.length + 1}`, from: a, to: b, text, style })
      from = to
    }
  }

  return autoLayout({ nodes: [...nodes.values()], edges, direction, extras })
}

// ---------------------------------------------------------------- fences in a document

export interface Fence {
  /** 0-based line of the opening ``` */
  start: number
  /** line of the closing ```, or the line count if it is missing */
  end: number
  indent: string
  body: string
}

export function mermaidFences(source: string): Fence[] {
  const lines = source.split('\n')
  const out: Fence[] = []
  for (let i = 0; i < lines.length; i++) {
    const open = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i])
    if (!open) continue
    const [, indent, marks, lang] = open
    let end = i + 1
    while (end < lines.length && !new RegExp(`^\\s*${marks[0]}{${marks.length},}\\s*$`).test(lines[end])) end++
    if (lang.toLowerCase() === 'mermaid') {
      const body = lines.slice(i + 1, end).map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()))
      out.push({ start: i, end, indent, body: body.join('\n') })
    }
    i = end
  }
  return out
}

export function replaceFence(source: string, fence: Fence, body: string): string {
  const lines = source.split('\n')
  const inside = body.split('\n').map((l) => fence.indent + l)
  return [...lines.slice(0, fence.start + 1), ...inside, ...lines.slice(fence.end)].join('\n')
}

/** Adds a block below the line at offset, separated by blank lines. */
export function insertFence(source: string, offset: number, body: string): { text: string; line: number } {
  // Never split another fenced block.
  let at = source.indexOf('\n', offset)
  if (at < 0) at = source.length
  const lineNo = source.slice(0, at).split('\n').length - 1
  const lines = source.split('\n')
  let after = lineNo
  let open: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(`{3,}|~{3,})/.exec(lines[i])
    if (m && !open) open = m[1]
    else if (m && open && m[1][0] === open[0] && m[1].length >= open.length) {
      open = null
      if (i >= lineNo) {
        after = i
        break
      }
    }
    if (i >= lineNo && !open) break
  }
  const before = lines.slice(0, after + 1)
  const rest = lines.slice(after + 1)
  while (before.length && !before.at(-1)!.trim()) before.pop()
  while (rest.length && !rest[0].trim()) rest.shift()
  const block = ['```mermaid', ...body.split('\n'), '```']
  const start = before.length ? before.length + 1 : 0
  return { text: [...before, ...(before.length ? [''] : []), ...block, '', ...rest].join('\n'), line: start }
}
