import { EditorSelection, type Extension, Prec, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, type MouseSelectionStyle } from '@codemirror/view'
import { modKey } from '../app/keyLabel'
import { wordRangeAt } from './text'

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/** Double click selects a Chinese word; CodeMirror would take everything up to the next punctuation mark. */
function selectWords(view: EditorView, event: MouseEvent): MouseSelectionStyle | null {
  if (event.detail !== 2 || event.button !== 0 || event.shiftKey || modKey(event) || event.altKey) return null
  const wordAt = (e: MouseEvent) => {
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false)
    return wordRangeAt(view.state, pos) ?? { from: pos, to: pos }
  }
  let start = wordAt(event)
  if (!CJK.test(view.state.sliceDoc(start.from, start.to))) return null
  return {
    get(current) {
      const end = wordAt(current)
      const range =
        end.from < start.from ? EditorSelection.range(start.to, end.from) : EditorSelection.range(start.from, Math.max(start.to, end.to))
      return EditorSelection.create([range])
    },
    update(update) {
      if (update.docChanged) start = { from: update.changes.mapPos(start.from), to: update.changes.mapPos(start.to) }
    }
  }
}

const TEXT_INSET = 17
const SCROLLBAR = 16

/** The empty margins beside the text column are outside the editable element; clicks there should still work. */
function selectFromMargin(event: MouseEvent, view: EditorView): void {
  const { scrollDOM, contentDOM } = view
  if (event.target !== scrollDOM || event.button !== 0) return
  if (event.clientX > scrollDOM.getBoundingClientRect().right - SCROLLBAR) return
  event.preventDefault()
  const posAt = (e: MouseEvent): number => {
    const { left, right } = contentDOM.getBoundingClientRect()
    const x = Math.min(right - TEXT_INSET, Math.max(left + TEXT_INSET, e.clientX))
    return view.posAtCoords({ x, y: e.clientY }, false)
  }
  const anchor = event.shiftKey ? view.state.selection.main.anchor : posAt(event)
  const select = (e: MouseEvent): void => view.dispatch({ selection: { anchor, head: posAt(e) }, userEvent: 'select.pointer' })
  const stop = (): void => {
    window.removeEventListener('mousemove', select)
    window.removeEventListener('mouseup', stop)
  }
  window.addEventListener('mousemove', select)
  window.addEventListener('mouseup', stop)
  select(event)
  view.focus()
}

export const marginClicks = (view: EditorView): (() => void) => {
  const listener = (event: MouseEvent): void => selectFromMargin(event, view)
  view.scrollDOM.addEventListener('mousedown', listener)
  return () => view.scrollDOM.removeEventListener('mousedown', listener)
}

/** Position on the line to highlight, or null to clear */
export const flashLine = StateEffect.define<number | null>()

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(flashLine)) next = e.value === null ? Decoration.none : Decoration.set(Decoration.line({ class: 'md-flash' }).range(e.value))
    }
    return next
  },
  provide: (f) => EditorView.decorations.from(f)
})

export const selectionSupport: Extension = [Prec.high(EditorView.mouseSelectionStyle.of(selectWords)), flashField]
