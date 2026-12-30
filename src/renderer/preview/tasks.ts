import type { ToggleTask } from './types'

/** Quote and list markers, the last one being a list marker, then "[ ]" or "[x]". */
const TASK_LINE = /^((?:\s*(?:>|(?:[-*+]|\d{1,9}[.)])(?=\s)))*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])\](?=\s)/

export function isTaskLine(line: string): boolean {
  return TASK_LINE.test(line)
}

export const toggleTask: ToggleTask = (source, line, checked) => {
  let start = 0
  for (let i = 0; i < line; i++) {
    start = source.indexOf('\n', start) + 1
    if (start === 0) return source
  }
  const newline = source.indexOf('\n', start)
  const text = source.slice(start, newline < 0 ? source.length : newline)
  const match = TASK_LINE.exec(text)
  if (!match || line < 0) return source
  const at = start + match[1]!.length
  return source.slice(0, at) + (checked ? 'x' : ' ') + source.slice(at + 1)
}
