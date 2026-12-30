import { syntaxTree } from '@codemirror/language'
import { describe, expect, it } from 'vitest'
import { hrefAt, pasteLink } from './links'
import { parse, run } from './testing'

describe('pasteLink', () => {
  const paste = (marked: string, url: string): string => run(marked, (s) => pasteLink(s, url))
  it('links the selected text', () => {
    expect(paste('see «文档» here', 'https://a.com/x\n')).toBe('see [文档](https://a.com/x)‸ here')
    expect(paste('«a» «b»', 'www.a.com')).toBe('[a](https://www.a.com)‸ [b](https://www.a.com)‸')
    expect(paste('«a»', 'https://a.com/x(1')).toBe('[a](https://a.com/x%281)‸')
  })
  it.each([
    ['«text»', 'https://a.com and more'],
    ['«text»', 'plain'],
    ['‸text', 'https://a.com'],
    ['«https://old.com»', 'https://a.com'],
    ['`«code»`', 'https://a.com'],
    ['[a](«b»)', 'https://a.com'],
    ['«a\nb»', 'https://a.com']
  ])('is a normal paste: %s ← %s', (marked, text) => {
    expect(pasteLink(parse(marked), text)).toBeNull()
  })
})

describe('hrefAt', () => {
  const href = (marked: string): string | null => {
    const state = parse(marked)
    return hrefAt(state, state.selection.main.head)
  }
  it.each([
    ['[te‸xt](a%20b.md#x "t")', 'a%20b.md#x'],
    ['![te‸xt](<a b.png>)', 'a b.png'],
    ['see https://a.‸com ok', 'https://a.com'],
    ['see www.a‸.com ok', 'https://www.a.com'],
    ['<me@‸a.com>', 'mailto:me@a.com'],
    ['[te‸xt][Ref]\n\n[ref]: http://b.c', 'http://b.c'],
    ['[re‸f]\n\n[ref]: http://b.c', 'http://b.c'],
    ['pl‸ain', null]
  ])('%s', (marked, expected) => {
    expect(href(marked)).toBe(expected)
  })
})

describe('parser', () => {
  const names = (text: string): string[] => {
    const result: string[] = []
    syntaxTree(parse(text)).iterate({ enter: (n) => void result.push(n.name) })
    return result
  }
  it('does not read front matter as heading or rule', () => {
    const found = names('---\ntitle: 你好\n---\n\n# H')
    expect(found).toContain('Frontmatter')
    expect(found).toContain('ATXHeading1')
    expect(found.some((n) => /Setext|HorizontalRule/.test(n))).toBe(false)
  })
  it('keeps emphasis out of formulas', () => {
    expect(names('$a_1 * b_2 * c$')).not.toContain('Emphasis')
    expect(names('$$\na_1 *b* c\n$$\n\n*x*').filter((n) => n === 'Emphasis')).toHaveLength(1)
    expect(names('costs $5 and $6')).not.toContain('InlineMath')
  })
})
