import { type EditorState, type Line, type TransactionSpec } from '@codemirror/state'
import { enclosing } from './language'
import { parseLine } from './lines'
import { displayWidth } from './text'

/** Range between two pipes, relative to the line start, including the padding. */
export interface Cell {
  from: number
  to: number
}
type Align = 'none' | 'left' | 'right' | 'center'

const DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/

/** Indentation and quote marks (or a list marker directly before the first pipe). */
function rowPrefixLength(text: string): number {
  const parts = parseLine(text)
  if (parts.marker && parts.content.startsWith('|')) return parts.contentStart
  return parts.quote.length + parts.indent.length
}

export function isDelimiterRow(text: string): boolean {
  return DELIMITER.test(text.slice(rowPrefixLength(text)))
}

/** Splits at pipes, except escaped ones and those inside code spans. */
export function splitRow(text: string): Cell[] {
  const cells: Cell[] = []
  let pos = rowPrefixLength(text)
  if (text[pos] === '|') pos++
  let start = pos
  while (pos < text.length) {
    const ch = text[pos]
    if (ch === '\\') {
      pos += 2
    } else if (ch === '`') {
      const run = /^`+/.exec(text.slice(pos))![0]
      const close = new RegExp(`[^\`]${run}(?!\`)`).exec(text.slice(pos + run.length))
      pos += run.length + (close ? close.index + 1 + run.length : 0)
    } else if (ch === '|') {
      cells.push({ from: start, to: pos })
      start = ++pos
    } else {
      pos++
    }
  }
  if (text.slice(start).trim() || !cells.length) cells.push({ from: start, to: text.length })
  return cells
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) return 'center'
  return left ? 'left' : right ? 'right' : 'none'
}

function pad(text: string, width: number, align: Align): string {
  const space = Math.max(0, width - displayWidth(text))
  if (align === 'right') return ' '.repeat(space) + text
  if (align === 'center') {
    const before = Math.floor(space / 2)
    return ' '.repeat(before) + text + ' '.repeat(space - before)
  }
  return text + ' '.repeat(space)
}

function delimiterCell(width: number, align: Align): string {
  const left = align === 'left' || align === 'center' ? ':' : ''
  const right = align === 'right' || align === 'center' ? ':' : ''
  return left + '-'.repeat(width - left.length - right.length) + right
}

const MIN_WIDTH = 3

/** Aligns the pipes. `rows[1]` must be the delimiter row. */
export function formatTable(rows: string[]): string[] {
  const table = rows.map((text) => splitRow(text).map((c) => text.slice(c.from, c.to).trim()))
  const count = Math.max(table[0].length, table[1].length)
  const aligns = Array.from({ length: count }, (_, i) => alignOf(table[1][i] ?? ''))
  const widths = aligns.map((_, i) =>
    table.reduce((max, cells, row) => (row === 1 ? max : Math.max(max, displayWidth(cells[i] ?? ''))), MIN_WIDTH)
  )
  return table.map((cells, row) => {
    const text = rows[row]
    const out = widths.map((width, i) => (row === 1 ? delimiterCell(width, aligns[i]) : pad(cells[i] ?? '', width, aligns[i])))
    // Surplus cells are not rendered, but dropping them would lose text.
    return `${text.slice(0, rowPrefixLength(text))}| ${[...out, ...cells.slice(count)].join(' | ')} |`
  })
}

interface TableAt {
  /** in document order; index 1 is the delimiter row */
  lines: Line[]
  row: number
}

export function tableAt(state: EditorState, pos: number): TableAt | null {
  const line = state.doc.lineAt(pos)
  const start = line.from + rowPrefixLength(line.text)
  const node = enclosing(state, start, start, /^Table$/)
  if (!node) return null
  const lines: Line[] = []
  const first = state.doc.lineAt(node.from).number
  const last = state.doc.lineAt(node.to).number
  for (let n = first; n <= last; n++) lines.push(state.doc.line(n))
  if (lines.length < 2 || !isDelimiterRow(lines[1].text)) return null
  return { lines, row: line.number - first }
}

/** Cells of a table line, [] for the delimiter row, null outside of tables. */
export function cellsOfLine(state: EditorState, line: Line): Cell[] | null {
  if (!line.text.includes('|')) return null
  const table = tableAt(state, line.from)
  if (!table) return null
  return table.row === 1 ? [] : splitRow(line.text)
}

function cellIndexAt(cells: Cell[], offset: number): number {
  const index = cells.findIndex((c) => offset <= c.to)
  return index < 0 ? cells.length - 1 : index
}

function trimmed(text: string, cell: Cell): Cell {
  const raw = text.slice(cell.from, cell.to)
  const content = raw.trim()
  if (!content) {
    const at = Math.min(cell.to, cell.from + 1)
    return { from: at, to: at }
  }
  const from = cell.from + raw.indexOf(content)
  return { from, to: from + content.length }
}

export function formatTableAt(state: EditorState): TransactionSpec | null {
  const { head } = state.selection.main
  const table = tableAt(state, head)
  if (!table) return null
  const before = table.lines.map((l) => l.text)
  const after = formatTable(before)
  const changes = table.lines
    .map((line, i) => ({ from: line.from, to: line.to, insert: after[i] }))
    .filter((c, i) => c.insert !== before[i])
  if (!changes.length) return null

  // Keep the cursor at the same character of the same cell.
  const line = table.lines[table.row]
  const cells = splitRow(line.text)
  const index = cellIndexAt(cells, head - line.from)
  const old = trimmed(line.text, cells[index])
  const now = trimmed(after[table.row], splitRow(after[table.row])[index])
  const offset = Math.max(0, Math.min(head - line.from - old.from, now.to - now.from))
  let lineStart = table.lines[0].from
  for (let i = 0; i < table.row; i++) lineStart += after[i].length + 1
  return { changes, selection: { anchor: lineStart + now.from + offset }, userEvent: 'input.format', scrollIntoView: true }
}

/** Selects the next or previous cell; past the last one, adds a row. Null outside of tables. */
export function moveCell(state: EditorState, dir: 1 | -1): TransactionSpec | null {
  const { head } = state.selection.main
  const table = tableAt(state, head)
  if (!table) return null
  const { lines } = table
  let row = table.row
  let cells = splitRow(lines[row].text)
  let index = row === 1 ? (dir > 0 ? cells.length : -1) : cellIndexAt(cells, head - lines[row].from) + dir

  if (index < 0 || index >= cells.length) {
    row += dir
    if (row === 1) row += dir
    if (row < 0) return {}
    if (row >= lines.length) return addRow(lines)
    cells = splitRow(lines[row].text)
    index = dir > 0 ? 0 : cells.length - 1
  }
  const target = trimmed(lines[row].text, cells[index])
  return {
    selection: { anchor: lines[row].from + target.from, head: lines[row].from + target.to },
    userEvent: 'select',
    scrollIntoView: true
  }
}

function addRow(lines: Line[]): TransactionSpec {
  const last = lines[lines.length - 1]
  const delimiter = lines[1].text
  const prefix = parseLine(delimiter)
  const cells = splitRow(delimiter).map((c) => ' '.repeat(Math.max(MIN_WIDTH, c.to - c.from)))
  const start = `\n${prefix.quote}${prefix.indent}|`
  return {
    changes: { from: last.to, insert: `${start}${cells.join('|')}|` },
    selection: { anchor: last.to + start.length + 1 },
    userEvent: 'input',
    scrollIntoView: true
  }
}
