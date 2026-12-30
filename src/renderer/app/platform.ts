import type { AppCommand } from '@shared/types'
import { COMMANDS } from './commands'
import { app } from './instance'
import { isMac } from './keyLabel'

const CODES: Record<string, string> = {
  Period: '.', Slash: '/', Backslash: '\\', Equal: '=', Minus: '-', Comma: ',', Enter: '↩', Tab: '⇥', NumpadAdd: '=', NumpadSubtract: '-'
}

const combo = (ctrl: boolean, alt: boolean, shift: boolean, key: string): string => `${+ctrl}${+alt}${+shift}${key}`

function comboOf(e: KeyboardEvent): string {
  const key = /^[a-z]$/i.test(e.key) ? e.key : (CODES[e.code] ?? e.code.replace(/^(Key|Digit)/, ''))
  return combo(e.ctrlKey, e.altKey, e.shiftKey, key.toUpperCase())
}

/**
 * On macOS the native menu runs the shortcuts. On Windows Chromium itself acts on keys such as Ctrl+B before
 * the menu sees them, so there the page handles every shortcut and the menu only displays them.
 */
export function installShortcuts(): void {
  if (isMac) return
  const commands = new Map<string, AppCommand>([
    [combo(true, false, false, 'Y'), 'edit.redo'],
    [combo(true, false, true, '='), 'view.zoomIn']
  ])
  for (const { id, keys } of COMMANDS) {
    if (!keys) continue
    const key = keys.replace(/^[⌃⌥⇧⌘]+/, '')
    commands.set(combo(/[⌃⌘]/.test(keys), keys.includes('⌥'), keys.includes('⇧'), key.toUpperCase()), id)
  }
  window.addEventListener('keydown', (e) => {
    // AltGr arrives as Ctrl+Alt but types a character.
    if (!e.ctrlKey || e.metaKey || e.isComposing || e.getModifierState('AltGraph')) return
    const id = commands.get(comboOf(e))
    if (!id) return
    e.preventDefault()
    e.stopImmediatePropagation()
    app.run(id)
  }, true)
}
