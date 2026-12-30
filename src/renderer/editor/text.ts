import type { EditorState } from '@codemirror/state'

const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|\ufe0f/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const ASCII_ONLY = /^[\x20-\x7e]*$/

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const words = new Intl.Segmenter('zh', { granularity: 'word' })

/** Columns in a monospace grid where CJK characters and emoji take two cells. */
export function displayWidth(text: string): number {
  if (ASCII_ONLY.test(text)) return text.length
  let width = 0
  for (const { segment } of graphemes.segment(text)) width += WIDE.test(segment) ? 2 : 1
  return width
}

const MAX_SEGMENTED = 400

/** Like state.wordAt, but splits runs of Chinese or Japanese into actual words. */
export function wordRangeAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const run = state.wordAt(pos)
  if (!run) return null
  const from = Math.max(run.from, pos - MAX_SEGMENTED)
  const to = Math.min(run.to, pos + MAX_SEGMENTED)
  const text = state.sliceDoc(from, to)
  if (!CJK.test(text)) return { from: run.from, to: run.to }
  let result: { from: number; to: number } | null = null
  for (const { segment, index } of words.segment(text)) {
    const start = from + index
    if (start > pos) break
    // The last match wins, so at a boundary this is the word after the cursor.
    if (start + segment.length >= pos) result = { from: start, to: start + segment.length }
  }
  return result
}

const URL_PATTERN = /^(?:https?:\/\/|mailto:|www\.)[^\s<>"]+$/i

/** The link target if the whole text is one URL. */
export function asUrl(text: string): string | null {
  const trimmed = text.trim()
  if (!URL_PATTERN.test(trimmed)) return null
  return /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed
}

/** Makes a URL or path safe inside `](…)`. */
export function linkDestination(url: string): string {
  let depth = 0
  let balanced = true
  for (const ch of url) {
    if (ch === '(') depth++
    else if (ch === ')' && --depth < 0) balanced = false
  }
  const encoded = url.replace(/\s/g, (ch) => encodeURIComponent(ch))
  return balanced && depth === 0 ? encoded : encoded.replace(/\(/g, '%28').replace(/\)/g, '%29')
}

export function longestRun(text: string, ch: string): number {
  let longest = 0
  let current = 0
  for (const c of text) {
    current = c === ch ? current + 1 : 0
    longest = Math.max(longest, current)
  }
  return longest
}
