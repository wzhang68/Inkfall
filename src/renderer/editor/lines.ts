import type { EditorState, Line } from '@codemirror/state'
import { enclosing, isVerbatimLine } from './language'

/** The block markup at the start of a line, split into its parts. All offsets are line-relative. */
export interface LineParts {
  /** quote markers, e.g. "> > " */
  quote: string
  indent: string
  /** "-", "*", "+", "3." or "3)"; empty when the line is not a list item */
  marker: string
  /** whitespace after the marker */
  gap: string
  /** " ", "x", "X" or null */
  check: string | null
  /** 0 when not an ATX heading */
  heading: number
  /** where the text after all of the above starts */
  contentStart: number
  content: string
}

const LINE = /^((?: {0,3}>[ \t]?)*)([ \t]*)(?:([-*+]|\d{1,9}[.)])([ \t]+|$)(?:\[([ xX])\](?:[ \t]+|$))?)?(?:(#{1,6})(?:[ \t]+|$))?/

export function parseLine(text: string): LineParts {
  const m = LINE.exec(text)!
  return {
    quote: m[1],
    indent: m[2],
    marker: m[3] ?? '',
    gap: m[4] ?? '',
    check: m[5] ?? null,
    heading: m[6]?.length ?? 0,
    contentStart: m[0].length,
    content: text.slice(m[0].length)
  }
}

/** End of quote, list and task markup, but not of heading marks. */
export function prefixEnd(text: string): number {
  const parts = parseLine(text)
  if (!parts.heading) return parts.contentStart
  return text.indexOf('#', parts.quote.length + parts.indent.length + parts.marker.length)
}

export const TAB_SIZE = 4

export function columns(whitespace: string): number {
  let width = 0
  for (const ch of whitespace) width += ch === '\t' ? TAB_SIZE - (width % TAB_SIZE) : 1
  return width
}

export const isOrdered = (marker: string): boolean => /^\d/.test(marker)

const NOT_A_LIST = /^(HorizontalRule|ListMark)$/

/** Whether the line really starts a list item, as opposed to looking like one ("* * *", "1998. " in a paragraph). */
export function isListLine(state: EditorState, line: Line, parts = parseLine(line.text)): boolean {
  if (!parts.marker || isVerbatimLine(state, line.from)) return false
  const markerFrom = line.from + parts.quote.length + parts.indent.length
  const node = enclosing(state, markerFrom, markerFrom + parts.marker.length, NOT_A_LIST)
  if (node?.name === 'HorizontalRule') return false
  // A bare "-" below a paragraph parses as a setext heading while it is being typed.
  return node !== null || !isOrdered(parts.marker)
}

/** Every line touched by the selection, once, in document order. */
export function selectedLines(state: EditorState): Line[] {
  const result: Line[] = []
  let last = 0
  for (const range of state.selection.ranges) {
    const end = state.doc.lineAt(range.to)
    let line = state.doc.lineAt(range.from)
    for (;;) {
      // A selection ending at the very start of a line does not visibly include that line.
      const included = range.empty || line.from !== range.to || line.from === range.from
      if (line.number > last && included) {
        result.push(line)
        last = line.number
      }
      if (line.number >= end.number) break
      line = state.doc.line(line.number + 1)
    }
  }
  return result
}
