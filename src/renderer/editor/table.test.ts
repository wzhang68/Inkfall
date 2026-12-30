import { describe, expect, it } from 'vitest'
import { formatTable, formatTableAt, moveCell, splitRow } from './table'
import { parse, run } from './testing'
import { displayWidth } from './text'

const cells = (text: string): string[] => splitRow(text).map((c) => text.slice(c.from, c.to).trim())

describe('splitRow', () => {
  it.each([
    ['| a | b |', ['a', 'b']],
    ['a | b', ['a', 'b']],
    ['| a \\| b | c |', ['a \\| b', 'c']],
    ['| `a|b` | c |', ['`a|b`', 'c']],
    ['| ``a`|b`` | c |', ['``a`|b``', 'c']],
    ['| a ` b | c |', ['a ` b', 'c']],
    ['|  |  |', ['', '']],
    ['> | a | b |', ['a', 'b']]
  ])('%s', (text, expected) => {
    expect(cells(text)).toEqual(expected)
  })
})

describe('formatTable', () => {
  it('aligns with wide characters and keeps alignment', () => {
    const rows = formatTable(['|名称|value|n|', '|:--|:-:|--:|', '|苹果 apple|x|12|', '|梨|'])
    expect(rows).toEqual([
      '| 名称       | value |   n |',
      '| :--------- | :---: | --: |',
      '| 苹果 apple |   x   |  12 |',
      '| 梨         |       |     |'
    ])
    expect(new Set(rows.map(displayWidth)).size).toBe(1)
  })
  it('is idempotent and keeps surplus cells and indentation', () => {
    const once = formatTable(['  a|b', '  -|-', '  1|2|3'])
    expect(once).toEqual(['  | a   | b   |', '  | --- | --- |', '  | 1   | 2   | 3 |'])
    expect(formatTable(once)).toEqual(once)
  })
  it('counts emoji as two columns', () => {
    expect(displayWidth('👨‍👩‍👧 ok')).toBe(5)
    expect(displayWidth('中文，a')).toBe(7)
  })
})

describe('in a document', () => {
  it('formats around the cursor', () => {
    expect(run('x\n\n|a|bcd|\n|-|-|\n|1|2‸2|\n\ny', formatTableAt)).toBe('x\n\n| a   | bcd |\n| --- | --- |\n| 1   | 2‸2  |\n\ny')
    expect(formatTableAt(parse('no | ta‸ble'))).toBeNull()
  })
  const next = (s: Parameters<typeof moveCell>[0]) => moveCell(s, 1)
  const prev = (s: Parameters<typeof moveCell>[0]) => moveCell(s, -1)
  it.each([
    ['| a‸ | b |\n|---|---|\n| c | d |', '| a | «b» |\n|---|---|\n| c | d |'],
    ['| a | b‸ |\n|---|---|\n| c | d |', '| a | b |\n|---|---|\n| «c» | d |'],
    ['| a | b |\n|---|---|\n| c | d‸ |', '| a | b |\n|---|---|\n| c | d |\n| ‸  |   |'],
    ['| a | b‸ |\n|---|---|', '| a | b |\n|---|---|\n| ‸  |   |'],
    ['| a‸ |  |\n|---|---|', '| a | ‸ |\n|---|---|']
  ])('Tab: %s', (before, after) => {
    expect(run(before, next)).toBe(after)
  })
  it('Shift+Tab goes back over the delimiter row and stops at the first cell', () => {
    expect(run('| a | b |\n|---|---|\n| c‸ | d |', prev)).toBe('| a | «b» |\n|---|---|\n| c | d |')
    expect(run('| a‸ | b |\n|---|---|', prev)).toBe('| a‸ | b |\n|---|---|')
  })
  it('ignores text outside of tables', () => {
    expect(next(parse('a ‸ b'))).toBeNull()
  })
})
