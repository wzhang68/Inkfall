import { EditorSelection, EditorState, type StateCommand, type TransactionSpec } from '@codemirror/state'
import { markdownExtension } from './language'
import { TAB_SIZE } from './lines'

/** "‸" is a cursor, "«…»" a selection. */
export function parse(marked: string): EditorState {
  const ranges = []
  let doc = ''
  let anchor = -1
  for (const ch of marked) {
    if (ch === '‸') ranges.push(EditorSelection.cursor(doc.length))
    else if (ch === '«') anchor = doc.length
    else if (ch === '»') ranges.push(EditorSelection.range(anchor, doc.length))
    else doc += ch
  }
  return EditorState.create({
    doc,
    selection: ranges.length ? EditorSelection.create(ranges) : undefined,
    extensions: [markdownExtension, EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(TAB_SIZE)]
  })
}

export function show(state: EditorState): string {
  let text = state.doc.toString()
  for (const r of [...state.selection.ranges].reverse()) {
    text = r.empty
      ? `${text.slice(0, r.head)}‸${text.slice(r.head)}`
      : `${text.slice(0, r.from)}«${text.slice(r.from, r.to)}»${text.slice(r.to)}`
  }
  return text
}

type Format = (state: EditorState) => TransactionSpec | null

export function applyTo(state: EditorState, format: Format): EditorState {
  const spec = format(state)
  return spec ? state.update(spec).state : state
}

export const run = (marked: string, format: Format): string => show(applyTo(parse(marked), format))
export const runTwice = (marked: string, format: Format): string => show(applyTo(applyTo(parse(marked), format), format))

export function press(marked: string, command: StateCommand): string {
  let state = parse(marked)
  command({ state, dispatch: (tr) => (state = tr.state) })
  return show(state)
}
