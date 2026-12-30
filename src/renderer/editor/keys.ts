import { defaultKeymap, deleteLine, moveLineDown, moveLineUp } from '@codemirror/commands'
import { closeSearchPanel, findNext, findPrevious, selectNextOccurrence } from '@codemirror/search'
import { type Extension, Prec } from '@codemirror/state'
import { type KeyBinding, keymap } from '@codemirror/view'
import { isMac } from '../app/keyLabel'
import { keepingNumbers } from './lists'
import { backspace, enter, indent, outdent, shiftTab, tab } from './typing'

/** Accelerators of the native menu (on Windows: app/platform.ts), which calls exec(). CodeMirror must neither handle nor swallow them. */
const MENU_KEYS = new Set(
  [
    ...['n', 'o', 's', 'w', 'p', 'b', 'i', 'k', 'e', 'f', 'z', '\\', '/', '=', '-', '0', '1', '2', '3'].map((k) => `Mod-${k}`),
    ...['f', 'c', 't', 'w', 'g', '0', '1', '2', '3', '4', '\\'].map((k) => `Alt-Mod-${k}`),
    ...['7', '8', '9', 'x', 'c', 'p', 'f', 'd', 'z', '.', '/'].map((k) => `Mod-Shift-${k}`),
    'Ctrl-Tab',
    'Ctrl-Shift-Tab'
  ].map(canonical)
)

function canonical(key: string): string {
  const parts = key.split(/-(?!$)/)
  const name = parts.pop()!
  return [...parts.map((p) => ((isMac ? /^(Cmd|Meta)$/ : /^Ctrl$/).test(p) ? 'Mod' : p)).sort(), name].join('-')
}

function withoutMenuKeys(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.flatMap((binding) => {
    const key = (isMac ? binding.mac : binding.win) ?? binding.key
    if (!key) return [binding]
    if (MENU_KEYS.has(canonical(key))) return []
    return MENU_KEYS.has(canonical(`Shift-${key}`)) ? [{ ...binding, shift: undefined }] : [binding]
  })
}

const searchScope = 'editor search-panel'

export const editorKeys: Extension = [
  Prec.high(
    keymap.of([
      { key: 'Enter', run: enter },
      { key: 'Backspace', run: backspace },
      { key: 'Tab', run: tab, shift: shiftTab },
      { key: 'Mod-]', run: indent },
      { key: 'Mod-[', run: outdent },
      { key: 'Alt-ArrowUp', run: keepingNumbers(moveLineUp) },
      { key: 'Alt-ArrowDown', run: keepingNumbers(moveLineDown) },
      { key: 'Shift-Mod-k', run: deleteLine },
      { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
      { key: 'Mod-g', run: findNext, shift: findPrevious, scope: searchScope, preventDefault: true },
      { key: 'F3', run: findNext, shift: findPrevious, scope: searchScope, preventDefault: true },
      { key: 'Escape', run: closeSearchPanel, scope: searchScope }
    ])
  ),
  keymap.of(withoutMenuKeys(defaultKeymap))
]
