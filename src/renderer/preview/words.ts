import type { Token } from 'markdown-it'
import type { CountSelection, TextStats } from './types'

export interface TextCount {
  /** Han and kana characters. Korean puts spaces between words, so it is counted by word. */
  cjk: number
  /** runs of other letters and digits */
  latin: number
  /** Chinese punctuation marks, which Word includes in its word count */
  punctuation: number
  /** visible characters, whitespace excluded */
  chars: number
}

export interface BlockCount extends TextCount {
  paragraphs: number
}

const CJK_SCRIPTS = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}'
const CJK = new RegExp(`[${CJK_SCRIPTS}]`, 'gu')
// An apostrophe inside an English word is not Chinese punctuation.
const PUNCTUATION = /[\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65…—·]|(?<![A-Za-z])[“”‘’]/gu
const LATIN = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’._-][\p{L}\p{M}\p{N}]+)*/gu
const ASCII_ONLY = /^[\x00-\x7f]*$/

export function countText(text: string): TextCount {
  const chars = [...text.replace(/\s+/g, '')].length
  if (ASCII_ONLY.test(text)) return { cjk: 0, latin: text.match(LATIN)?.length ?? 0, punctuation: 0, chars }
  const cjk = text.match(CJK)?.length ?? 0
  const latin = text.replace(CJK, ' ').match(LATIN)?.length ?? 0
  return { cjk, latin, punctuation: text.match(PUNCTUATION)?.length ?? 0, chars }
}

export function countTokens(tokens: Token[]): BlockCount {
  // In tight lists the paragraphs around the items are hidden; those are items, not paragraphs.
  const paragraphs = tokens.filter((t) => t.type === 'paragraph_open' && !t.hidden).length
  return { ...countText(readableText(tokens)), paragraphs }
}

/** Characters and words of any text, e.g. a selection. */
export function summarize({ cjk, latin, punctuation, chars }: TextCount): TextStats {
  const words = cjk + latin
  return {
    words, withPunctuation: words + punctuation, cjk, latin, chars,
    minutes: words === 0 ? 0 : Math.max(1, Math.round(cjk / 400 + latin / 200))
  }
}

/** The text a reader sees in a block; formulas, diagrams and raw HTML tags are left out. */
export function readableText(tokens: Token[]): string {
  let text = ''
  for (const token of tokens) {
    if (token.type === 'inline') text += inlineText(token.children ?? []) + '\n'
    else if (token.type === 'code_block') text += token.content
    else if (token.type === 'fence' && !/^\s*(?:mermaid|math)\b/i.test(token.info)) text += token.content
    else if (token.type === 'html_block') text += token.content.replace(/<!--[\s\S]*?-->|<[^>]*>/g, ' ')
  }
  return text
}

function inlineText(children: Token[]): string {
  let text = ''
  for (const child of children) {
    if (child.type === 'text' || child.type === 'code_inline' || child.type === 'emoji') text += child.content
    else if (child.type === 'softbreak' || child.type === 'hardbreak') text += '\n'
  }
  return text
}

export const countSelection: CountSelection = (text) => summarize(countText(text))
