import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { COMMANDS } from './commands'

const SYMBOLS: Record<string, string> = { Cmd: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃', Enter: '↩', Tab: '⇥', '\\\\': '\\' }
const ORDER = '⌃⌥⇧⌘'

it('shows the same shortcuts as the native menu', () => {
  const menu = readFileSync('src/main/menu.ts', 'utf8')
  const native = new Map<string, string>()
  for (const [, id, keys] of menu.matchAll(/item\('[^']+', '([^']+)'(?:, '([^']+)')?\)/g)) {
    if (native.has(id)) continue
    const parts = (keys ?? '').split('+').filter(Boolean).map((k) => SYMBOLS[k] ?? k)
    const key = parts.pop() ?? ''
    native.set(id, parts.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).join('') + key)
  }
  for (const c of COMMANDS) expect([c.id, c.keys ?? '']).toEqual([c.id, native.get(c.id)])
})
