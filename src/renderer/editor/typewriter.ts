import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

/** Keeps the cursor line in the middle while typing or moving by keyboard. Clicking does not make the page jump. */
export const typewriterScroll = EditorState.transactionExtender.of((tr) => {
  const byKeyboard = tr.docChanged ? tr.isUserEvent('input') || tr.isUserEvent('delete') : tr.isUserEvent('select')
  if (!byKeyboard || tr.isUserEvent('select.pointer') || tr.isUserEvent('input.replace')) return null
  return { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) }
})
