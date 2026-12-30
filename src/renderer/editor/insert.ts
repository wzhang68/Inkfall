import { EditorSelection, type EditorState, type SelectionRange, type TransactionSpec } from '@codemirror/state'
import { t } from '@shared/i18n'
import { toggleInline } from './inline'
import { enclosing } from './language'
import { formatTable } from './table'
import { asUrl, linkDestination, longestRun, wordRangeAt } from './text'

const CONTAINER = /^(FencedCode|CodeBlock|Table|Frontmatter|BlockMath|CommentBlock|HTMLBlock)$/

/** Inserts text as a block of its own, separated by blank lines. The selection is relative to the text. */
function insertBlock(
  state: EditorState,
  text: string,
  anchor: number,
  { head = anchor, lineBelow = false } = {}
): TransactionSpec {
  const { doc } = state
  let line = doc.lineAt(state.selection.main.to)
  for (let node = enclosing(state, line.from, line.from, CONTAINER); node; node = node.parent) {
    if (!CONTAINER.test(node.name)) continue
    const end = doc.sliceString(node.to - 1, node.to) === '\n' ? node.to - 1 : node.to
    if (end > line.to) line = doc.lineAt(end)
  }
  const isBlankLine = (n: number): boolean => n < 1 || n > doc.lines || !doc.line(n).text.trim()
  const isBlank = !line.text.trim()
  const from = isBlank ? line.from : line.to
  const before = isBlank ? (isBlankLine(line.number - 1) ? '' : '\n') : '\n\n'
  const isLast = line.number === doc.lines
  const after = isBlankLine(line.number + 1) && !(isLast && lineBelow) ? '' : '\n'
  const start = from + before.length
  return {
    changes: { from, to: line.to, insert: before + text + after },
    selection: { anchor: start + anchor, head: start + head },
    scrollIntoView: true,
    userEvent: 'input'
  }
}

/** Whole lines covered by the main selection */
function lineSpan(state: EditorState): { from: number; to: number; text: string } {
  const { main } = state.selection
  const { from } = state.doc.lineAt(main.from)
  const last = state.doc.lineAt(main.to)
  const to = last.from === main.to && main.to > from ? last.from - 1 : last.to
  return { from, to, text: state.sliceDoc(from, to) }
}

function wrapLines(state: EditorState, fence: string): TransactionSpec {
  const { from, to } = lineSpan(state)
  const shift = fence.length + 1
  return {
    changes: [
      { from, insert: `${fence}\n` },
      { from: to, insert: `\n${fence}` }
    ],
    selection: { anchor: from + shift, head: to + shift },
    scrollIntoView: true,
    userEvent: 'input.format'
  }
}

/** Removes the first and last line of a fenced block. */
function unwrapLines(state: EditorState, name: RegExp, fence: RegExp): TransactionSpec | null {
  const { main } = state.selection
  const node = enclosing(state, main.from, main.to, name)
  if (!node) return null
  const first = state.doc.lineAt(node.from)
  const last = state.doc.lineAt(node.to)
  if (last.number - first.number < 2 || !fence.test(last.text)) return null
  return {
    changes: [
      { from: first.from, to: first.to + 1 },
      { from: last.from - 1, to: last.to }
    ],
    scrollIntoView: true,
    userEvent: 'input.format'
  }
}

export function toggleCodeBlock(state: EditorState): TransactionSpec {
  const unwrapped = unwrapLines(state, /^FencedCode$/, /^[\s>]*(?:`{3,}|~{3,})\s*$/)
  if (unwrapped) return unwrapped
  if (state.selection.main.empty) return insertBlock(state, '```\n\n```', 4)
  return wrapLines(state, '`'.repeat(Math.max(3, longestRun(lineSpan(state).text, '`') + 1)))
}

export function insertMath(state: EditorState): TransactionSpec | null {
  const { main } = state.selection
  const unwrapped = unwrapLines(state, /^BlockMath$/, /^[\s>]*\$\$\s*$/)
  if (unwrapped) return unwrapped
  if (main.empty && !state.doc.lineAt(main.head).text.trim()) return insertBlock(state, '$$\n\n$$', 3)
  if (state.doc.lineAt(main.from).number !== state.doc.lineAt(main.to).number) return wrapLines(state, '$$')
  return toggleInline(state, 'math')
}

export function insertRule(state: EditorState): TransactionSpec {
  return insertBlock(state, '---', 4, { lineBelow: true })
}

export function insertTable(state: EditorState): TransactionSpec {
  const heading = t('editor.heading')
  const first = `${heading} 1`
  const rows = formatTable([`| ${first} | ${heading} 2 | ${heading} 3 |`, '| --- | --- | --- |', '|  |  |  |', '|  |  |  |'])
  return insertBlock(state, rows.join('\n'), 2, { head: 2 + first.length })
}

const IMAGE_PATH = /^[^\s<>"]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/i

interface NewLink {
  from: number
  to: number
  insert: string
  /** relative to the start of the inserted text */
  cursor: number
}

function wrapLink(state: EditorState, range: SelectionRange, image: boolean): NewLink {
  const open = image ? '![' : '['
  const word = range.empty && !image ? wordRangeAt(state, range.head) : null
  const { from, to } = word ?? range
  const text = state.sliceDoc(from, to)
  const url = asUrl(text) ?? (image && IMAGE_PATH.test(text.trim()) ? text.trim() : null)
  if (url) return { from, to, insert: `${open}](${linkDestination(url)})`, cursor: open.length }
  const insert = `${open}${text}]()`
  // With text the target is missing, without it a link still needs its text; an image needs its path most.
  return { from, to, insert, cursor: text || image ? insert.length - 1 : open.length }
}

export function insertLink(state: EditorState, image: boolean): TransactionSpec {
  const { main, ranges, mainIndex } = state.selection
  const node = enclosing(state, main.from, main.to, image ? /^Image$/ : /^Link$/)
  if (node && ranges.length === 1 && !(main.empty && (main.head === node.from || main.head === node.to))) {
    const url = node.getChild('URL')
    // An existing target is selected for editing; a link that never got one is undone.
    if (url) return { selection: { anchor: url.from, head: url.to }, scrollIntoView: true, userEvent: 'select' }
    const [open, close] = node.getChildren('LinkMark')
    if (open && close) {
      return {
        changes: [
          { from: node.from, to: open.to },
          { from: close.from, to: node.to }
        ],
        scrollIntoView: true,
        userEvent: 'input.format'
      }
    }
  }
  const links = ranges.map((r) => wrapLink(state, r, image))
  let offset = 0
  const cursors = links.map((l) => {
    const cursor = EditorSelection.cursor(l.from + l.cursor + offset)
    offset += l.insert.length - (l.to - l.from)
    return cursor
  })
  return {
    changes: links.map(({ from, to, insert }) => ({ from, to, insert })),
    selection: EditorSelection.create(cursors, mainIndex),
    scrollIntoView: true,
    userEvent: 'input.format'
  }
}
