import { describe, expect, it } from 'vitest'
import { toggleInline } from './inline'
import { insertLink, insertMath, insertRule, insertTable, toggleCodeBlock } from './insert'
import { applyTo, parse, run, runTwice, show } from './testing'
import { typeBacktick, wrapSelection } from './typing'

const bold = (s: Parameters<typeof toggleInline>[0]) => toggleInline(s, 'bold')
const italic = (s: Parameters<typeof toggleInline>[0]) => toggleInline(s, 'italic')
const code = (s: Parameters<typeof toggleInline>[0]) => toggleInline(s, 'code')
const strike = (s: Parameters<typeof toggleInline>[0]) => toggleInline(s, 'strike')

describe('toggleInline', () => {
  it.each([
    ['a «word» b', 'a **«word»** b'],
    ['a wo‸rd b', 'a **wo‸rd** b'],
    ['a word‸', 'a **word‸**'],
    ['‸word', '**‸word**'],
    ['a ‸ b', 'a **‸** b'],
    ['a« word »b', 'a« **word** »b'],
    ['«one» and «two»', '**«one»** and **«two»**'],
    ['- «item\n- [ ] two»', '- **«item**\n- [ ] **two»**'],
    ['> «quote\n\nplain»', '> **«quote**\n\n**plain»**'],
    ['# «Title»', '# **«Title»**'],
    ['我们在测‸试代码', '我们在**测‸试**代码']
  ])('bold: %s', (before, after) => {
    expect(run(before, bold)).toBe(after)
  })

  it.each([
    'a «word» b', 'a wo‸rd b', 'a word‸', '‸word', 'a ‸ b', '«one» and «two»', '我们在测‸试代码', '«他说。»然后',
    '- «item\n- [ ] two»', '| «a | b» |\n|---|---|\n| c | d |'
  ])('applied twice restores: %s', (text) => {
    const plain = parse(text).doc.toString()
    for (const format of [bold, italic, code, strike]) {
      expect(applyTo(applyTo(parse(text), format), format).doc.toString()).toBe(plain)
    }
  })

  it.each([
    ['a «**word**» b', 'a «word» b'],
    ['a **«word»** b', 'a «word» b'],
    ['a «**word»** b', 'a «word» b'],
    ['a __wo‸rd__ b', 'a wo‸rd b'],
    ['***wo‸rd***', '*wo‸rd*'],
    ['**two wo‸rds**', 'two wo‸rds'],
    // Not parsed as bold by CommonMark because of the punctuation, but the marks are still there.
    ['他说**«你好。»**然后', '他说«你好。»然后']
  ])('unwraps bold: %s', (before, after) => {
    expect(run(before, bold)).toBe(after)
  })

  it('keeps bold and italic apart', () => {
    expect(run('**wo‸rd**', italic)).toBe('***wo‸rd***')
    expect(run('***wo‸rd***', italic)).toBe('**wo‸rd**')
    expect(run('*wo‸rd*', bold)).toBe('***wo‸rd***')
  })

  it('absorbs bold inside a larger selection', () => {
    expect(run('«a **b** c»', bold)).toBe('**«a b c»**')
  })

  it('splits at table cells and leaves the delimiter row alone', () => {
    expect(run('«| a | b |\n|---|---|\n| c | d |»', bold)).toBe('«| **a** | **b** |\n|---|---|\n| **c** | **d** |»')
  })

  it('uses a longer fence for code that contains backticks', () => {
    expect(run('«a`b»', code)).toBe('`` «a`b» ``')
    expect(runTwice('«a`b»', code)).toBe('«a`b»')
  })

  it('does nothing in code blocks and front matter', () => {
    expect(run('```\nwo‸rd\n```', bold)).toBe('```\nwo‸rd\n```')
    expect(run('---\ntitle: wo‸rd\n---\n', bold)).toBe('---\ntitle: wo‸rd\n---\n')
  })
})

describe('links', () => {
  const link = (s: Parameters<typeof insertLink>[0]) => insertLink(s, false)
  const image = (s: Parameters<typeof insertLink>[0]) => insertLink(s, true)
  it.each([
    ['see «docs» here', 'see [docs](‸) here'],
    ['see do‸cs here', 'see [docs](‸) here'],
    ['«https://a.com/x»', '[‸](https://a.com/x)'],
    ['a ‸ b', 'a [‸]() b'],
    ['[docs](‸)', 'docs‸'],
    ['[do‸cs](http://a.b)', '[docs](«http://a.b»)']
  ])('link: %s', (before, after) => {
    expect(run(before, link)).toBe(after)
  })
  it.each([
    ['‸', '![](‸)'],
    ['«alt»', '![alt](‸)'],
    ['«assets/a.png»', '![‸](assets/a.png)']
  ])('image: %s', (before, after) => {
    expect(run(before, image)).toBe(after)
  })
})

describe('blocks', () => {
  it('inserts a table with the first cell selected', () => {
    expect(run('text‸\nmore', insertTable).split('\n')).toEqual([
      'text', '',
      '| «标题 1» | 标题 2 | 标题 3 |',
      '| ------ | ------ | ------ |',
      '|        |        |        |',
      '|        |        |        |',
      '', 'more'
    ])
  })
  it('inserts a code block, after a table or code block rather than into it', () => {
    expect(run('‸', toggleCodeBlock)).toBe('```\n‸\n```')
    expect(run('| ‸a |\n|---|\n\nend', toggleCodeBlock)).toBe('| a |\n|---|\n\n```\n‸\n```\n\nend')
  })
  it('wraps and unwraps lines in a code block', () => {
    expect(run('one\n«two\nthr»ee', toggleCodeBlock)).toBe('one\n```\n«two\nthree»\n```')
    expect(runTwice('one\n«two\nthree»', toggleCodeBlock)).toBe('one\n«two\nthree»')
  })
  it('inserts a rule that cannot turn the line above into a heading', () => {
    expect(run('text‸', insertRule)).toBe('text\n\n---\n‸')
    expect(run('text‸\n\nmore', insertRule)).toBe('text\n\n---\n‸\nmore')
    expect(run('text‸\nmore', insertRule)).toBe('text\n\n---\n‸\nmore')
    expect(run('```\nco‸de\n\n```', insertRule)).toBe('```\ncode\n\n```\n\n---\n‸')
  })
  it('inserts math inline or as a block', () => {
    expect(run('‸', insertMath)).toBe('$$\n‸\n$$')
    expect(run('a «x_1» b', insertMath)).toBe('a $«x_1»$ b')
    expect(runTwice('a «x_1» b', insertMath)).toBe('a «x_1» b')
  })
})

describe('typing', () => {
  it('wraps a selection in marks', () => {
    expect(run('a «b» c', (s) => wrapSelection(s, '*'))).toBe('a *«b»* c')
    expect(wrapSelection(parse('```\n«b»\n```'), '*')).toBeNull()
    expect(wrapSelection(parse('a ‸ c'), '*')).toBeNull()
  })
  it('pairs backticks without disturbing fences and words', () => {
    let state = parse('用‸')
    const type = (): void => {
      const spec = typeBacktick(state) ?? state.replaceSelection('`')
      state = state.update(spec).state
    }
    type()
    expect(show(state)).toBe('用`‸`')
    type()
    expect(show(state)).toBe('用``‸')
    type()
    expect(show(state)).toBe('用```‸')
    expect(typeBacktick(parse('don‸'))).toBeNull()
    expect(typeBacktick(parse('‸word'))).toBeNull()
  })
})
