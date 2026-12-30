import { describe, expect, it } from 'vitest'
import { polish } from './polish'

describe('polish', () => {
  it.each([
    ['嗯，今天我们，呃，讨论一下方案。', '今天我们，讨论一下方案。'],
    ['那个，我觉得可以。', '我觉得可以。'],
    ['我我觉得这个这个方案不错', '我觉得这个方案不错'],
    ['Um, I think the the plan is good.', 'I think the plan is good.'],
    ['uh so we should ship it', 'so we should ship it']
  ])('removes fillers and stutters: %s', (raw, out) => expect(polish(raw)).toBe(out))

  it.each([
    '那个方案不错，就是贵了点。', '谢谢，我去看看妈妈。', '他呃逆了。', '啊呀，忘了。',
    '第一次来，第二名也不错。', 'He had had enough, that that is clear.', '版本 3.5 更快。'
  ])('leaves real words alone: %s', (s) => expect(polish(s)).toBe(s))

  it('fixes spacing and punctuation in mixed text', () => {
    expect(polish('用React写UI,然后发布v2版本.')).toBe('用 React 写 UI，然后发布 v2 版本。')
    expect(polish('今天,天气 不错')).toBe('今天，天气不错')
  })
  it('understands spoken breaks', () => {
    expect(polish('第一段写完了，换行，继续写。新段落。结束')).toBe('第一段写完了。\n继续写。\n\n结束')
    expect(polish('这里需要换行符。')).toBe('这里需要换行符。')
  })
  it('turns counted points into a list', () => {
    expect(polish('今天有三件事，第一，修复bug。第二，写文档，第三点，发版。大家加油。'))
      .toBe('今天有三件事：\n\n1. 修复 bug\n2. 写文档\n3. 发版\n\n大家加油。')
    expect(polish('Two things. First, fix it. Second, ship it.')).toBe('Two things:\n\n1. fix it\n2. ship it')
  })
  it('handles silence', () => {
    expect(polish('  ')).toBe('')
    expect(polish('嗯。')).toBe('')
  })
})
