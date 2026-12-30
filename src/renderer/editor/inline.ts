import { type ChangeSpec, EditorSelection, type EditorState, type Line, type SelectionRange, type TransactionSpec } from '@codemirror/state'
import { enclosing, isVerbatimLine, treeUpTo } from './language'
import { isListLine, parseLine } from './lines'
import { cellsOfLine } from './table'
import { longestRun, wordRangeAt } from './text'

export type InlineKind = 'bold' | 'italic' | 'strike' | 'code' | 'math'

const MARK: Record<InlineKind, string> = { bold: '**', italic: '*', strike: '~~', code: '`', math: '$' }
const NODE: Record<InlineKind, RegExp> = {
  bold: /^StrongEmphasis$/,
  italic: /^Emphasis$/,
  strike: /^Strikethrough$/,
  code: /^InlineCode$/,
  math: /^InlineMath$/
}

interface Span {
  from: number
  to: number
}
interface Edit extends Span {
  insert: string
}

const remove = (from: number, to: number): Edit => ({ from, to, insert: '' })

/** Whether a run of `count` mark characters on both sides includes this kind: *** is bold and italic, ** only bold. */
function runMatches(kind: InlineKind, count: number): boolean {
  if (kind === 'italic') return count === 1 || count >= 3
  return count >= MARK[kind].length
}

function runLength(text: string, ch: string, fromEnd: boolean): number {
  let n = 0
  while (n < text.length && text[fromEnd ? text.length - 1 - n : n] === ch) n++
  return n
}

/** Edits that unwrap a span, found through the syntax tree or, where Markdown would not parse it, by looking at the text. */
function unwrapEdits(state: EditorState, span: Span, kind: InlineKind): Edit[] | null {
  const mark = MARK[kind]
  const size = mark.length
  const empty = span.from === span.to
  const node = enclosing(state, span.from, span.to, NODE[kind])
  if (node?.firstChild && node.lastChild && !(empty && (span.from === node.from || span.from === node.to))) {
    let open = node.firstChild.to
    let close = node.lastChild.from
    const inner = state.sliceDoc(open, close)
    if (kind === 'code' && open - node.from > 1 && /^ .* $/s.test(inner)) {
      open++
      close--
    }
    return [remove(node.from, open), remove(close, node.to)]
  }

  const line = state.doc.lineAt(span.from)
  const ch = mark[0]
  const outside = Math.min(
    runLength(state.sliceDoc(line.from, span.from), ch, true),
    runLength(state.sliceDoc(span.to, line.to), ch, false)
  )
  if (runMatches(kind, outside)) {
    return [remove(span.from - size, span.from), remove(span.to, span.to + size)]
  }
  const text = state.sliceDoc(span.from, span.to)
  const inside = Math.min(runLength(text, ch, false), runLength(text, ch, true))
  if (text.length > inside * 2 && runMatches(kind, inside) && !text.slice(inside, -inside).includes(mark)) {
    return [remove(span.from, span.from + size), remove(span.to - size, span.to)]
  }
  return null
}

function wrapEdits(state: EditorState, span: Span, kind: InlineKind): Edit[] {
  const edits: Edit[] = []
  let open = MARK[kind]
  let close = open
  if (kind === 'code') {
    const text = state.sliceDoc(span.from, span.to)
    if (text.includes('`')) {
      const fence = '`'.repeat(longestRun(text, '`') + 1)
      open = `${fence} `
      close = ` ${fence}`
    }
  } else {
    // Bold inside the new bold span would end it early, so it is absorbed.
    treeUpTo(state, span.to).iterate({
      from: span.from,
      to: span.to,
      enter: ({ node }) => {
        if (!NODE[kind].test(node.name) || node.from < span.from || node.to > span.to) return
        if (!node.firstChild || !node.lastChild) return
        edits.push(remove(node.from, node.firstChild.to), remove(node.lastChild.from, node.to))
      }
    })
  }
  return [{ from: span.from, to: span.from, insert: open }, ...edits, { from: span.to, to: span.to, insert: close }]
}

function trimSpan(state: EditorState, from: number, to: number): Span | null {
  const text = state.sliceDoc(from, to)
  if (!text.trim()) return null
  return { from: from + text.length - text.trimStart().length, to: to - text.length + text.trimEnd().length }
}

/** Inline marks cannot cross lines, table cells or block markup, so a selection is split at those. */
function spansOf(state: EditorState, range: SelectionRange): Span[] {
  const spans: Span[] = []
  const last = state.doc.lineAt(range.to).number
  for (let n = state.doc.lineAt(range.from).number; n <= last; n++) {
    const line = state.doc.line(n)
    if (isVerbatimLine(state, line.from)) continue
    const cells = cellsOfLine(state, line)
    const areas = cells
      ? cells.map((c) => ({ from: line.from + c.from, to: line.from + c.to }))
      : [{ from: line.from + markupEnd(state, line), to: line.to }]
    for (const area of areas) {
      const from = Math.max(range.from, area.from)
      const to = Math.min(range.to, area.to)
      const span = from < to ? trimSpan(state, from, to) : null
      if (span) spans.push(span)
    }
  }
  return spans
}

function markupEnd(state: EditorState, line: Line): number {
  const parts = parseLine(line.text)
  if (parts.marker && !isListLine(state, line, parts)) return parts.quote.length + parts.indent.length
  return parts.contentStart
}

export function toggleInline(state: EditorState, kind: InlineKind): TransactionSpec | null {
  const mark = MARK[kind]
  const edits = new Map<string, Edit>()
  const add = (list: Edit[]): void => {
    for (const e of list) edits.set(`${e.from}:${e.to}:${e.insert}`, e)
  }
  const bare: number[] = []
  const targets: { span: Span; unwrap: Edit[] | null }[] = []

  for (const range of state.selection.ranges) {
    if (!range.empty) {
      for (const span of spansOf(state, range)) targets.push({ span, unwrap: unwrapEdits(state, span, kind) })
      continue
    }
    const at = { from: range.head, to: range.head }
    const around = unwrapEdits(state, at, kind)
    if (around) {
      targets.push({ span: at, unwrap: around })
    } else if (!isVerbatimLine(state, state.doc.lineAt(range.head).from)) {
      const word = wordRangeAt(state, range.head)
      if (word) targets.push({ span: word, unwrap: unwrapEdits(state, word, kind) })
      else bare.push(range.head)
    }
  }
  if (!targets.length && !bare.length) return null

  const unwrapAll = targets.length > 0 && targets.every((t) => t.unwrap)
  for (const { span, unwrap } of targets) {
    if (unwrapAll) add(unwrap!)
    else if (!unwrap) add(wrapEdits(state, span, kind))
  }
  for (const pos of bare) add([{ from: pos, to: pos, insert: mark + mark }])

  const changes = state.changes([...edits.values()] as ChangeSpec[])
  const wordEnds = new Set(targets.filter((t) => t.span.from !== t.span.to).map((t) => t.span.to))
  const ranges = state.selection.ranges.map((range) => {
    if (!range.empty) {
      const from = changes.mapPos(range.from, 1)
      const to = Math.max(from, changes.mapPos(range.to, -1))
      return range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from)
    }
    if (bare.includes(range.head)) return EditorSelection.cursor(changes.mapPos(range.head, -1) + mark.length)
    return EditorSelection.cursor(changes.mapPos(range.head, wordEnds.has(range.head) ? -1 : 1))
  })
  return {
    changes,
    selection: EditorSelection.create(ranges, state.selection.mainIndex),
    scrollIntoView: true,
    userEvent: 'input.format'
  }
}
