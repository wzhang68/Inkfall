import { type ChangeSpec, ChangeSet, EditorSelection, type EditorState, type StateCommand, type Text, type TransactionSpec } from '@codemirror/state'
import { isVerbatimLine } from './language'
import { type LineParts, TAB_SIZE, columns, isListLine, isOrdered, parseLine, selectedLines } from './lines'

export type ListKind = 'bullet' | 'ordered' | 'task'

const LOOKAROUND = 2000
const FENCE = /^\s*(?:`{3,}|~{3,})/

const indentOf = (parts: LineParts): number => columns(parts.indent)
/** Column where the text of a list item starts; children must be indented at least this far. */
const contentColumn = (parts: LineParts): number =>
  indentOf(parts) + parts.marker.length + Math.max(1, Math.min(parts.gap.length, 4))
const isBlank = (parts: LineParts): boolean => !parts.marker && !parts.heading && !parts.content.trim()

/** A line that cannot belong to the list above it. */
function endsList(doc: Text, n: number): boolean {
  const parts = parseLine(doc.line(n).text)
  if (isBlank(parts) || parts.marker || parts.indent) return false
  return parts.heading > 0 || n === 1 || isBlank(parseLine(doc.line(n - 1).text))
}

function listBlock(doc: Text, lineNumber: number): { first: number; last: number } {
  let first = lineNumber
  let last = lineNumber
  while (first > 1 && lineNumber - first < LOOKAROUND && !endsList(doc, first)) first--
  while (last < doc.lines && last - lineNumber < LOOKAROUND && !endsList(doc, last + 1)) last++
  return { first, last }
}

interface Level {
  indent: number
  content: number
  /** "." or ")"; empty for bullets */
  delimiter: string
  next: number
  count: number
  /** "1. 1. 1." style: all items share a number on purpose */
  constant: boolean
  /** how far children must move because the marker got wider */
  shift: number
}

/**
 * Makes the numbers of the ordered lists around a line consecutive again.
 * `moved` lines carry a number from elsewhere, so a list that begins with one starts at `start` instead.
 */
function renumberChanges(doc: Text, lineNumber: number, moved: ReadonlySet<number>, start: number): ChangeSpec[] {
  const changes: ChangeSpec[] = []
  const { first, last } = listBlock(doc, lineNumber)
  const levels: Level[] = []
  let inFence = false
  let afterBlank = false
  for (let n = first; n <= last; n++) {
    const line = doc.line(n)
    const parts = parseLine(line.text)
    if (isBlank(parts)) {
      afterBlank = true
      continue
    }
    const indent = indentOf(parts)
    const isFence = FENCE.test(line.text.slice(parts.quote.length))
    const isItem = parts.marker !== '' && !inFence && !isFence
    if (isItem || afterBlank) {
      while (levels.length && indent < levels[levels.length - 1].content) {
        if (isItem && indent >= levels[levels.length - 1].indent) break
        levels.pop()
      }
    }
    if (isFence) inFence = !inFence
    afterBlank = false

    const top = levels.at(-1)
    const sibling = isItem && top && indent < top.content ? top : null
    const parent = sibling ? levels.at(-2) : top
    if (parent?.shift) changes.push({ from: line.from + parts.quote.length, insert: ' '.repeat(parent.shift) })
    if (!isItem) continue

    const delimiter = isOrdered(parts.marker) ? parts.marker.slice(-1) : ''
    const own = parseInt(parts.marker, 10)
    let level: Level
    if (sibling && sibling.delimiter === delimiter) {
      level = sibling
      if (level.count === 1 && own === level.next - 1 && !moved.has(n)) level.constant = true
    } else {
      if (sibling) levels.pop()
      level = { indent, content: 0, delimiter, next: moved.has(n) ? start : own, count: 0, constant: false, shift: 0 }
      levels.push(level)
    }
    level.count++
    level.content = contentColumn(parts)
    level.shift = parent?.shift ?? 0
    if (delimiter && !level.constant) {
      const marker = `${level.next}${delimiter}`
      if (marker !== parts.marker) {
        const from = line.from + parts.quote.length + parts.indent.length
        changes.push({ from, to: from + parts.marker.length, insert: marker })
        level.shift += Math.max(0, marker.length - parts.marker.length)
      }
      level.next++
    }
  }
  return changes
}

/** Extends a change so that ordered lists around the given lines (numbered after the change) stay consecutive. */
function renumbered(
  state: EditorState,
  spec: TransactionSpec,
  around: Iterable<number>,
  moved: ReadonlySet<number> = new Set(),
  start = 1
): TransactionSpec {
  const tr = state.update(spec)
  let doc = tr.newDoc
  let changes = tr.changes
  let selection = tr.newSelection
  let done = 0
  for (const n of around) {
    if (n <= done || n > doc.lines) continue
    done = listBlock(doc, n).last
    const fix = ChangeSet.of(renumberChanges(doc, n, moved, start), doc.length)
    if (fix.empty) continue
    doc = fix.apply(doc)
    changes = changes.compose(fix)
    selection = selection.map(fix, 1)
  }
  return { ...spec, changes, selection }
}

/** Wraps a line-moving command so that it leaves ordered lists consecutive. */
export function keepingNumbers(command: StateCommand): StateCommand {
  return ({ state, dispatch }) =>
    command({
      state,
      dispatch: (tr) => {
        const { newDoc, newSelection } = tr
        const around = new Set<number>()
        for (const range of newSelection.ranges) {
          // Including the neighbours: one of them may be the new first item of the list.
          const first = Math.max(1, newDoc.lineAt(range.from).number - 1)
          const last = Math.min(newDoc.lines, newDoc.lineAt(range.to).number + 1)
          for (let n = first; n <= last; n++) around.add(n)
        }
        const { indent } = parseLine(newDoc.lineAt(newSelection.main.head).text)
        const items = [...around]
          .map((n) => ({ n, parts: parseLine(newDoc.line(n).text) }))
          .filter(({ parts }) => isOrdered(parts.marker) && parts.indent === indent)
        if (!items.length) return dispatch(tr)
        const start = Math.min(...items.map(({ parts }) => parseInt(parts.marker, 10)))
        const spec: TransactionSpec = {
          changes: tr.changes,
          selection: newSelection,
          scrollIntoView: true,
          userEvent: 'move.line'
        }
        const sorted = [...around].sort((a, b) => a - b)
        dispatch(state.update(renumbered(state, spec, sorted, new Set(items.map(({ n }) => n)), start)))
      }
    })
}

function nextMarker(doc: Text, lineNumber: number, parts: LineParts): string {
  if (!isOrdered(parts.marker)) return parts.marker
  const own = parseInt(parts.marker, 10)
  // In a "1. 1. 1." list the neighbours have the same number.
  for (const dir of [-1, 1]) {
    for (let n = lineNumber + dir; n >= 1 && n <= doc.lines && Math.abs(n - lineNumber) < LOOKAROUND; n += dir) {
      const other = parseLine(doc.line(n).text)
      if (isBlank(other) || indentOf(other) >= contentColumn(parts)) continue
      if (isOrdered(other.marker) && indentOf(other) === indentOf(parts) && parseInt(other.marker, 10) === own) return parts.marker
      break
    }
  }
  return `${own + 1}${parts.marker.slice(-1)}`
}

/** Enter inside lists and quotes. Null means the default newline applies. */
export function continueMarkup(state: EditorState): TransactionSpec | null {
  const { doc, selection } = state
  const edits: { from: number; to: number; insert: string }[] = []
  for (const range of selection.ranges) {
    const line = doc.lineAt(range.from)
    const parts = parseLine(line.text)
    const isItem = isListLine(state, line, parts)
    if (!isItem && (!parts.quote || isVerbatimLine(state, line.from))) return null
    const markupEnd = isItem ? parts.contentStart : parts.quote.length
    if (range.from - line.from < markupEnd) return null

    if (range.empty && !line.text.slice(markupEnd).trim()) {
      return selection.ranges.length > 1 ? null : exitMarkup(state, parts, isItem)
    }
    const before = doc.sliceString(line.from + markupEnd, range.from)
    const endLine = doc.lineAt(range.to)
    const after = endLine.text.slice(range.to - endLine.from)
    const check = parts.check === null ? '' : '[ ] '
    const marker = isItem ? parts.indent + nextMarker(doc, line.number, parts) + (parts.gap || ' ') + check : ''
    edits.push({
      from: range.from - (before.length - before.trimEnd().length),
      to: range.to + (after.length - after.trimStart().length),
      insert: `\n${parts.quote}${marker}`
    })
  }
  const changes = state.changes(edits)
  const newDoc = changes.apply(doc)
  const cursors = edits.map((e) => EditorSelection.cursor(changes.mapPos(e.to, 1)))
  const spec: TransactionSpec = {
    changes,
    selection: EditorSelection.create(cursors, selection.mainIndex),
    scrollIntoView: true,
    userEvent: 'input'
  }
  return renumbered(state, spec, cursors.map((c) => newDoc.lineAt(c.head).number))
}

/** Enter on an empty item or quote line: one level up, and at the top level back to plain text. */
function exitMarkup(state: EditorState, parts: LineParts, isItem: boolean): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head)
  if (isItem && parts.indent) {
    const outdented = indentList(state, -1)
    if (outdented) return outdented
  }
  const from = line.from + (isItem ? parts.quote.length : 0)
  const spec: TransactionSpec = {
    changes: { from, to: line.to },
    selection: { anchor: from },
    scrollIntoView: true,
    userEvent: 'input'
  }
  return isOrdered(parts.marker) ? renumbered(state, spec, [line.number + 1]) : spec
}

/** Backspace directly after a task box, list marker or quote mark removes the markup as a unit. */
export function deleteMarkup(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || !main.empty) return null
  const line = state.doc.lineAt(main.head)
  const parts = parseLine(line.text)
  const isItem = isListLine(state, line, parts)
  if (!isItem && (!parts.quote || isVerbatimLine(state, line.from))) return null
  const quoteEnd = line.from + parts.quote.length
  const markerFrom = quoteEnd + parts.indent.length
  const textFrom = markerFrom + parts.marker.length + parts.gap.length
  let from = -1
  if (isItem && parts.check !== null && main.head === line.from + parts.contentStart) from = textFrom
  else if (isItem && parts.gap && main.head === textFrom) from = markerFrom
  else if (!isItem && main.head === quoteEnd) from = line.from + parts.quote.lastIndexOf('>')
  if (from < 0) return null
  return { changes: { from, to: main.head }, scrollIntoView: true, userEvent: 'delete.backward' }
}

function makeIndent(width: number, tabs: boolean): string {
  return tabs ? '\t'.repeat(Math.floor(width / TAB_SIZE)) + ' '.repeat(width % TAB_SIZE) : ' '.repeat(width)
}

/** Tab / Shift+Tab on list items; children move along. Null when the selection does not start in a list item. */
export function indentList(state: EditorState, dir: 1 | -1): TransactionSpec | null {
  const { doc } = state
  const lines = selectedLines(state)
  if (!lines.length || !isListLine(state, lines[0])) return null
  const groups: number[][] = []
  for (const { number } of lines) {
    const group = groups.at(-1)
    if (group && group[group.length - 1] === number - 1) group.push(number)
    else groups.push([number])
  }

  const changes: ChangeSpec[] = []
  const moved = new Set<number>()
  let reached = 0
  for (const group of groups) {
    const first = group[0]
    if (first <= reached || !isListLine(state, doc.line(first))) continue
    const indent = indentOf(parseLine(doc.line(first).text))
    const block = listBlock(doc, first)
    const target = dir > 0 ? childColumn(doc, first, block.first, indent) : parentColumn(doc, first, block.first, indent)
    if (target === null || target === indent) continue
    let tabs = false
    for (let n = block.first; n <= block.last && !tabs; n++) tabs = parseLine(doc.line(n).text).indent.startsWith('\t')
    const delta = tabs && dir > 0 ? TAB_SIZE : target - indent

    let last = group[group.length - 1]
    let lastItem = last
    while (lastItem > first && !isListLine(state, doc.line(lastItem))) lastItem--
    const lastIndent = indentOf(parseLine(doc.line(lastItem).text))
    while (last < block.last) {
      const next = parseLine(doc.line(last + 1).text)
      if (!isBlank(next) && indentOf(next) <= lastIndent) break
      last++
    }
    for (let n = first; n <= last; n++) {
      const line = doc.line(n)
      const parts = parseLine(line.text)
      if (isBlank(parts)) continue
      const from = line.from + parts.quote.length
      const insert = makeIndent(Math.max(0, indentOf(parts) + delta), tabs)
      changes.push({ from, to: from + parts.indent.length, insert })
      moved.add(n)
    }
    reached = last
  }
  if (!changes.length) return {}
  const set = state.changes(changes)
  const spec: TransactionSpec = {
    changes: set,
    selection: state.selection.map(set, 1),
    scrollIntoView: true,
    userEvent: 'input.indent'
  }
  return renumbered(state, spec, moved, moved)
}

/** The item becomes a child of the sibling above it. Null when there is none: Markdown cannot express that. */
function childColumn(doc: Text, lineNumber: number, blockFirst: number, indent: number): number | null {
  for (let n = lineNumber - 1; n >= blockFirst; n--) {
    const parts = parseLine(doc.line(n).text)
    if (!parts.marker || indentOf(parts) > indent) continue
    return indent < contentColumn(parts) ? contentColumn(parts) : null
  }
  return null
}

function parentColumn(doc: Text, lineNumber: number, blockFirst: number, indent: number): number {
  for (let n = lineNumber - 1; n >= blockFirst; n--) {
    const parts = parseLine(doc.line(n).text)
    if (parts.marker && indentOf(parts) < indent) return indentOf(parts)
  }
  return 0
}

function kindOf(parts: LineParts): ListKind {
  if (isOrdered(parts.marker)) return 'ordered'
  return parts.check === null ? 'bullet' : 'task'
}

function markerFor(kind: ListKind, parts: LineParts): string {
  if (kind === 'ordered') return isOrdered(parts.marker) ? `${parts.marker} ` : '1. '
  const bullet = parts.marker && !isOrdered(parts.marker) ? parts.marker : '-'
  return kind === 'task' ? `${bullet} [ ] ` : `${bullet} `
}

export function toggleList(state: EditorState, kind: ListKind): TransactionSpec | null {
  const { doc } = state
  const selected = selectedLines(state).filter((l) => !isVerbatimLine(state, l.from))
  const targets = new Map<number, LineParts>()
  let item: LineParts | null = null
  for (const line of selected) {
    const parts = parseLine(line.text)
    if (isBlank(parts) && selected.length > 1) continue
    if (isListLine(state, line, parts)) item = parts
    // Further paragraphs of an item stay what they are.
    else if (item && indentOf(parts) >= contentColumn(item)) continue
    else item = null
    // "1998. " at the start of a paragraph line is text, not a marker to replace.
    const text = { ...parts, marker: '', contentStart: parts.marker ? parts.quote.length + parts.indent.length : parts.contentStart }
    targets.set(line.number, item ? parts : text)
  }
  if (!targets.size) return null
  const removing = [...targets.values()].every((p) => p.marker && kindOf(p) === kind)

  const changes: ChangeSpec[] = []
  // Items whose children have to follow a marker that got wider
  const parents: { oldContent: number; shift: number }[] = []
  const numbers = [...targets.keys()]
  const lastTarget = numbers[numbers.length - 1]
  const { last } = listBlock(doc, lastTarget)
  for (let n = numbers[0]; n <= last; n++) {
    const line = doc.line(n)
    const target = targets.get(n)
    const parts = target ?? parseLine(line.text)
    if (isBlank(parts) && !target) continue
    const indent = indentOf(parts)
    while (parents.length && indent < parents[parents.length - 1].oldContent) parents.pop()
    if (n > lastTarget && !parents.length) break
    const shift = parents.at(-1)?.shift ?? 0
    const from = line.from + parts.quote.length
    if (!target) {
      if (shift) changes.push({ from, insert: ' '.repeat(shift) })
      continue
    }
    const marker = removing ? '' : markerFor(kind, target)
    if (target.marker && !removing) {
      const width = marker.length - (kind === 'task' ? 4 : 0)
      const oldContent = contentColumn(parts)
      parents.push({ oldContent, shift: Math.max(0, indent + shift + width - oldContent) })
    }
    changes.push({ from, to: line.from + parts.contentStart, insert: parts.indent + ' '.repeat(shift) + marker })
  }
  const set = state.changes(changes)
  const spec: TransactionSpec = {
    changes: set,
    selection: state.selection.map(set, 1),
    scrollIntoView: true,
    userEvent: 'input.format'
  }
  if (!removing) return renumbered(state, spec, numbers, new Set(numbers))
  return renumbered(state, spec, [lastTarget + 1])
}
