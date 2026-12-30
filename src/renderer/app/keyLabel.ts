import { t } from '@shared/i18n'

/** The same test CodeMirror uses to decide what "Mod" means. */
export const isMac = /Mac/.test(navigator.platform)

const NAMES: Record<string, string> = { '⌃': 'Ctrl', '⌘': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift', '↩': 'Enter', '⇥': 'Tab' }

/** Shortcuts are written the macOS way everywhere in the code; this is how the user gets to see them. */
export function keyLabel(keys: string, mac = isMac): string {
  if (mac) return keys
  const modifiers = ['⌃', '⌘', '⌥', '⇧'].filter((m) => keys.includes(m)).map((m) => NAMES[m])
  const key = keys.replace(/[⌃⌥⇧⌘]/g, '')
  return [...modifiers, NAMES[key] ?? key].join('+')
}

/** Cmd on macOS, Ctrl elsewhere. */
export const modKey = (e: { metaKey: boolean; ctrlKey: boolean }): boolean => (isMac ? e.metaKey : e.ctrlKey)

export const revealLabel = (): string => t(isMac ? 'reveal.mac' : 'reveal.windows')
export const trashLabel = (): string => t(isMac ? 'trash.mac' : 'trash.windows')
