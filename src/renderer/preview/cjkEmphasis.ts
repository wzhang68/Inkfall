import type { MarkdownIt } from 'markdown-it'

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u

/**
 * CommonMark needs a space or punctuation outside "**" when there is punctuation inside, so
 * "**注意：**请先保存" would stay literal: Chinese has no spaces. Next to a CJK character the
 * punctuation condition is dropped; everything else follows the specification.
 */
export function cjkEmphasis(md: MarkdownIt): void {
  const Base = md.inline.State
  const { isWhiteSpace, isPunctCharCode } = md.utils

  md.inline.State = class extends Base {
    override scanDelims(start: number, canSplitWord: boolean) {
      const result = super.scanDelims(start, canSplitWord)
      const before = lastCodePoint(this.src, start)
      const after = this.src.codePointAt(start + result.length)
      if (before === undefined || after === undefined || start + result.length >= this.posMax) return result
      if (isWhiteSpace(before) || isWhiteSpace(after)) return result
      if (canSplitWord && isPunctCharCode(before) && isCjk(after)) result.can_close = true
      if (canSplitWord && isPunctCharCode(after) && isCjk(before)) result.can_open = true
      return result
    }
  }
}

function isCjk(codePoint: number): boolean {
  return CJK.test(String.fromCodePoint(codePoint))
}

function lastCodePoint(text: string, end: number): number | undefined {
  if (end === 0) return undefined
  const unit = text.charCodeAt(end - 1)
  const isLowSurrogate = (unit & 0xfc00) === 0xdc00
  return text.codePointAt(isLowSurrogate && end > 1 ? end - 2 : end - 1)
}
