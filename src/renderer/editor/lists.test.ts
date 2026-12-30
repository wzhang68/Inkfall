import { moveLineDown, moveLineUp } from '@codemirror/commands'
import { describe, expect, it } from 'vitest'
import { setHeading, toggleQuote } from './blocks'
import { continueMarkup, deleteMarkup, indentList, keepingNumbers, toggleList } from './lists'
import { press, run, runTwice } from './testing'

describe('Enter', () => {
  it.each([
    ['- a‸', '- a\n- ‸'],
    ['* a b‸c', '* a b\n* ‸c'],
    ['- [x] done‸', '- [x] done\n- [ ] ‸'],
    ['1. a‸\n2. b', '1. a\n2. ‸\n3. b'],
    ['1. a‸\n1. b\n1. c', '1. a\n1. ‸\n1. b\n1. c'],
    ['3) a‸', '3) a\n4) ‸'],
    ['> quote‸', '> quote\n> ‸'],
    ['> - a‸', '> - a\n> - ‸'],
    ['- a\n  - b‸', '- a\n  - b\n  - ‸'],
    ['9. a‸\n10. b\n    - child', '9. a\n10. ‸\n11. b\n    - child'],
    ['8. a‸\n9. b\n   - child', '8. a\n9. ‸\n10. b\n    - child']
  ])('continues: %s', (before, after) => {
    expect(run(before, continueMarkup)).toBe(after)
  })

  it.each([
    ['- a\n- ‸', '- a\n‸'],
    ['- [ ] ‸', '‸'],
    ['> a\n> ‸', '> a\n‸'],
    ['> - ‸', '> ‸'],
    ['- a\n  - ‸', '- a\n- ‸'],
    ['text\n- ‸', 'text\n‸']
  ])('leaves an empty item: %s', (before, after) => {
    expect(run(before, continueMarkup)).toBe(after)
  })

  it.each(['plain‸', '‸- a', '```\n- a‸\n```', '* * *‸', 'in\n1998. year‸', '---\ntags:\n- a‸\n---\n'])('is left alone: %s', (text) => {
    expect(run(text, continueMarkup)).toBe(text)
  })
})

describe('Tab', () => {
  const indent = (s: Parameters<typeof indentList>[0]) => indentList(s, 1)
  const outdent = (s: Parameters<typeof indentList>[0]) => indentList(s, -1)
  it.each([
    ['- a\n- b‸', '- a\n  - b‸'],
    ['1. a\n2. b‸\n3. c', '1. a\n   1. b‸\n2. c'],
    ['- a\n- b‸\n  - child\n- c', '- a\n  - b‸\n    - child\n- c'],
    ['- a\n«- b\n- c»', '- a\n  «- b\n  - c»'],
    ['- a\n\t- x\n- b‸', '- a\n\t- x\n\t- b‸'],
    ['1. a\n   1. x\n2. b‸', '1. a\n   1. x\n   2. b‸'],
    ['- a‸', '- a‸'],
    ['- a\n  - b‸', '- a\n  - b‸']
  ])('indents: %s', (before, after) => {
    expect(run(before, indent)).toBe(after)
  })
  it.each([
    ['- a\n  - b‸', '- a\n- b‸'],
    ['1. a\n   1. b‸\n2. c', '1. a\n2. b‸\n3. c'],
    ['- a\n  - b‸\n    - child', '- a\n- b‸\n  - child'],
    ['- a‸', '- a‸']
  ])('outdents: %s', (before, after) => {
    expect(run(before, outdent)).toBe(after)
  })
})

describe('Backspace', () => {
  it.each([
    ['- ‸a', '‸a'],
    ['- [ ] ‸a', '- ‸a'],
    ['  1. ‸a', '  ‸a'],
    ['> ‸a', '‸a'],
    ['- a‸', '- a‸']
  ])('%s', (before, after) => {
    expect(run(before, deleteMarkup)).toBe(after)
  })
})

describe('toggleList', () => {
  const bullet = (s: Parameters<typeof toggleList>[0]) => toggleList(s, 'bullet')
  const ordered = (s: Parameters<typeof toggleList>[0]) => toggleList(s, 'ordered')
  const task = (s: Parameters<typeof toggleList>[0]) => toggleList(s, 'task')
  it.each([
    ['«a\n\nb»', '- «a\n\n- b»', bullet],
    ['«- a\n- b\n- c»', '«1. a\n2. b\n3. c»', ordered],
    ['«1. a\n2. b»', '«- [ ] a\n- [ ] b»', task],
    ['«- [x] a\n- [ ] b»', '«- a\n- b»', bullet],
    ['«- a\n  - b\n  - c\n- d»', '«1. a\n   1. b\n   2. c\n2. d»', ordered],
    ['- a‸\n  - b\n\nend', '1. a‸\n   - b\n\nend', ordered],
    ['1. a\nb‸', '1. a\n2. b‸', ordered],
    ['# Title‸', '- Title‸', bullet],
    ['> a‸', '> - a‸', bullet],
    ['‸', '- ‸', bullet]
  ])('%s', (before, after, format) => {
    expect(run(before, format)).toBe(after)
  })
  it.each(['a‸', '  a‸', '«a\nb»', '> a‸'])('applied twice restores: %s', (text) => {
    const strip = (s: string): string => s.replace(/[‸«»]/g, '')
    for (const format of [bullet, ordered, task]) expect(strip(runTwice(text, format))).toBe(strip(text))
  })
})

describe('headings and quotes', () => {
  const h2 = (s: Parameters<typeof setHeading>[0]) => setHeading(s, 2)
  it.each([
    ['ti‸tle', '## ti‸tle'],
    ['# ti‸tle', '## ti‸tle'],
    ['## ti‸tle', 'ti‸tle'],
    ['‸', '## ‸'],
    ['«a\n\nb»', '## «a\n\n## b»'],
    ['- it‸em', '## it‸em'],
    ['> a‸', '> ## a‸'],
    ['Ti‸tle\n===\n\ntext', '## Ti‸tle\n\ntext'],
    ['```\nco‸de\n```', '```\nco‸de\n```']
  ])('heading: %s', (before, after) => {
    expect(run(before, h2)).toBe(after)
  })
  it('paragraph removes any level', () => {
    expect(run('«# a\n### b»', (s) => setHeading(s, 0))).toBe('«a\nb»')
  })
  it('quotes, including blank lines between, and back', () => {
    expect(run('«a\n\nb»', toggleQuote)).toBe('> «a\n>\n> b»')
    expect(runTwice('«a\n\nb»', toggleQuote)).toBe('«a\n\nb»')
  })
})

describe('moving lines', () => {
  it('keeps numbers consecutive', () => {
    expect(press('1. a\n2. b\n3. c‸', keepingNumbers(moveLineUp))).toBe('1. a\n2. c‸\n3. b')
    expect(press('1. a‸\n2. b', keepingNumbers(moveLineDown))).toBe('1. b\n2. a‸')
    expect(press('1. x\n   3. a\n   4. b‸\n2. y', keepingNumbers(moveLineUp))).toBe('1. x\n   3. b‸\n   4. a\n2. y')
    expect(press('5. a\n6. b‸', keepingNumbers(moveLineUp))).toBe('5. b‸\n6. a')
  })
})
