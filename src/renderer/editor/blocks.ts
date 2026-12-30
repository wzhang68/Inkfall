import type { ChangeSpec, EditorState, Line, TransactionSpec } from '@codemirror/state'
import { enclosing, isVerbatimLine } from './language'
import { isListLine, parseLine, selectedLines } from './lines'
import { cellsOfLine } from './table'

function formatSpec(state: EditorState, changes: ChangeSpec[]): TransactionSpec {
  const set = state.changes(changes)
  return { changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent: 'input.format' }
}

function setextUnderline(state: EditorState, line: Line): { level: number; line: Line } | null {
  const node = enclosing(state, line.from, line.to, /^SetextHeading/)
  return node && { level: Number(node.name.at(-1)), line: state.doc.lineAt(node.to) }
}

/** Level 0 is a paragraph. Applying the level a line already has turns it back into a paragraph. */
export function setHeading(state: EditorState, level: number): TransactionSpec | null {
  const selected = selectedLines(state).filter((l) => !isVerbatimLine(state, l.from) && !cellsOfLine(state, l))
  const targets = selected
    .filter((l) => l.text.trim() || selected.length === 1)
    .map((line) => ({ line, parts: parseLine(line.text), underline: setextUnderline(state, line) }))
    .filter(({ line, underline }) => line.number !== underline?.line.number)
  if (!targets.length) return null
  const isSet = targets.every(({ parts, underline }) => (parts.heading || underline?.level || 0) === level)
  const next = isSet ? 0 : level

  const changes: ChangeSpec[] = []
  const removedUnderlines = new Set<number>()
  for (const { line, parts, underline } of targets) {
    const isText = parts.marker && !isListLine(state, line, parts)
    const markupTo = isText ? parts.quote.length + parts.indent.length : parts.contentStart
    changes.push({
      from: line.from + parts.quote.length,
      to: line.from + markupTo,
      insert: next ? `${'#'.repeat(next)} ` : ''
    })
    if (underline && !removedUnderlines.has(underline.line.number)) {
      removedUnderlines.add(underline.line.number)
      changes.push({ from: underline.line.from - 1, to: underline.line.to })
    }
  }
  return formatSpec(state, changes)
}

const QUOTE = /^ {0,3}>[ \t]?/

export function toggleQuote(state: EditorState): TransactionSpec | null {
  const lines = selectedLines(state).filter((l) => !enclosing(state, l.from, l.from, /^Frontmatter$/))
  if (!lines.length) return null
  const filled = lines.filter((l) => l.text.trim())
  const quoted = filled.length > 0 && filled.every((l) => QUOTE.test(l.text))
  const changes = lines.map((line) => {
    if (quoted) return { from: line.from, to: line.from + (QUOTE.exec(line.text)?.[0].length ?? 0) }
    return { from: line.from, insert: line.text.trim() || lines.length === 1 ? '> ' : '>' }
  })
  return formatSpec(state, changes)
}
