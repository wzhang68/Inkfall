import { describe, expect, it } from 'vitest'
import { diffText } from './diff'

const apply = (text: string, changes: ReturnType<typeof diffText>): string =>
  [...changes].reverse().reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text)

describe('diffText', () => {
  it('returns separate changes for separate edits', () => {
    const before = 'one\ntwo\nthree\nfour\nfive\n'
    const after = 'ONE\ntwo\nthree\nfour\nfive!\n'
    const changes = diffText(before, after)
    expect(changes).toEqual([
      { from: 0, to: 3, insert: 'ONE' },
      { from: 23, to: 23, insert: '!' }
    ])
    expect(apply(before, changes)).toBe(after)
  })
  it('is empty for equal texts and handles empty ones', () => {
    expect(diffText('a', 'a')).toEqual([])
    expect(diffText('', 'a\nb')).toEqual([{ from: 0, to: 0, insert: 'a\nb' }])
    expect(diffText('a\nb', '')).toEqual([{ from: 0, to: 3, insert: '' }])
  })
  it('does not split surrogate pairs', () => {
    expect(diffText('x😀y', 'x😁y')).toEqual([{ from: 1, to: 3, insert: '😁' }])
  })
  it('reproduces random edits', () => {
    let seed = 7
    const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    for (let round = 0; round < 300; round++) {
      const lines = Array.from({ length: random(30) }, () => 'ab\n中'.slice(0, random(4) + 1).repeat(random(3)))
      const edited = lines.flatMap((l) => (random(5) === 0 ? [] : random(5) === 0 ? [l, `new${random(9)}`] : [l]))
      const [before, after] = [lines.join('\n'), edited.join('\n')]
      expect(apply(before, diffText(before, after))).toBe(after)
    }
  })
  it('gives up on very different texts quickly', () => {
    const before = Array.from({ length: 20000 }, (_, i) => `a${i}`).join('\n')
    const after = Array.from({ length: 20000 }, (_, i) => `b${i}`).join('\n')
    const start = performance.now()
    expect(apply(before, diffText(before, after))).toBe(after)
    expect(performance.now() - start).toBeLessThan(500)
  })
})
