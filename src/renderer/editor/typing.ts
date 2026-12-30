import { closeBrackets, deleteBracketPair } from '@codemirror/autocomplete'
import { indentLess, indentMore } from '@codemirror/commands'
import { EditorSelection, type EditorState, type Extension, Prec, type StateCommand, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { isVerbatimLine } from './language'
import { deleteMarkup, continueMarkup, indentList } from './lists'
import { moveCell } from './table'

const WRAPPING = new Set(['*', '_', '`', '~'])

/** Typing a mark over selected text wraps the text instead of replacing it. */
export function wrapSelection(state: EditorState, mark: string): TransactionSpec | null {
  if (!WRAPPING.has(mark)) return null
  const wrappable = state.selection.ranges.every((r) => {
    const line = state.doc.lineAt(r.from)
    return !r.empty && r.to <= line.to && !isVerbatimLine(state, line.from)
  })
  if (!wrappable) return null
  const spec = state.changeByRange((r) => ({
    changes: [
      { from: r.from, insert: mark },
      { from: r.to, insert: mark }
    ],
    range: EditorSelection.range(r.anchor + 1, r.head + 1)
  }))
  return { ...spec, scrollIntoView: true, userEvent: 'input.type' }
}

/** Closes a backtick only where a code span can start, and never in the way of typing a ``` fence. */
export function typeBacktick(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || !main.empty) return null
  const line = state.doc.lineAt(main.head)
  if (isVerbatimLine(state, line.from)) return null
  const before = line.text.slice(0, main.head - line.from)
  const after = line.text.slice(main.head - line.from)
  const base = { scrollIntoView: true, userEvent: 'input.type' }
  if (after.startsWith('`') && before.split('`').length % 2 === 0) {
    return { ...base, selection: { anchor: main.head + 1 } }
  }
  if (/[\w`\\]$/.test(before) || !/^(?:$|[\s)\]}>，。；：、！？）】」』”.,;:!?])/.test(after)) return null
  return { ...base, changes: { from: main.head, insert: '``' }, selection: { anchor: main.head + 1 } }
}

const markInput = EditorView.inputHandler.of((view, from, to, text) => {
  const { main } = view.state.selection
  if (view.compositionStarted || view.state.readOnly || from !== main.from || to !== main.to) return false
  const spec = wrapSelection(view.state, text) ?? (text === '`' ? typeBacktick(view.state) : null)
  if (!spec) return false
  view.dispatch(spec)
  return true
})

export const typingAids: Extension = [Prec.high(markInput), closeBrackets()]

const command =
  (create: (state: EditorState) => TransactionSpec | null): StateCommand =>
  ({ state, dispatch }) => {
    const spec = state.readOnly ? null : create(state)
    if (!spec) return false
    dispatch(state.update(spec))
    return true
  }

export const enter: StateCommand = command(continueMarkup)

const deleteBackticks = command((state) => {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || !main.empty) return null
  const around = state.sliceDoc(Math.max(0, main.head - 2), main.head + 2)
  if (!/^[^`]?``[^`]?$/.test(around) || state.sliceDoc(main.head - 1, main.head + 1) !== '``') return null
  return { changes: { from: main.head - 1, to: main.head + 1 }, scrollIntoView: true, userEvent: 'delete.backward' }
})

export const backspace: StateCommand = (target) =>
  command(deleteMarkup)(target) || deleteBackticks(target) || deleteBracketPair(target)

export const tab: StateCommand = (target) =>
  command((state) => moveCell(state, 1) ?? indentList(state, 1))(target) || insertSpaces(target)

export const shiftTab: StateCommand = (target) =>
  command((state) => moveCell(state, -1) ?? indentList(state, -1))(target) || indentLess(target)

export const indent: StateCommand = (target) => command((state) => indentList(state, 1))(target) || indentMore(target)
export const outdent: StateCommand = (target) => command((state) => indentList(state, -1))(target) || indentLess(target)

const insertSpaces: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore({ state, dispatch })
  dispatch(state.update(state.replaceSelection('  '), { scrollIntoView: true, userEvent: 'input' }))
  return true
}
