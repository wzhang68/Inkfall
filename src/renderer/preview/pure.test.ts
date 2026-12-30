import { describe, expect, test } from 'vitest'
import { normalizePath, resolveAsset } from './assets'
import { matchKeys } from './diff'
import { Slugger, slugify } from './slug'
import { toggleTask } from './tasks'

test('slugs follow GitHub', () => {
  expect(slugify('Hello, World! 你好（世界）')).toBe('hello-world-你好世界')
  expect(slugify('C++ & snake_case')).toBe('c--snake_case')
  const slugger = new Slugger()
  expect(['a', 'a', 'a-1', 'a', '！'].map((text) => slugger.next(text))).toEqual(['a', 'a-1', 'a-1-1', 'a-2', 'section'])
})

describe('toggleTask', () => {
  test.each([
    ['- [ ] a', true, '- [x] a'],
    ['* [x] a [ ] b', false, '* [ ] a [ ] b'],
    ['1. [X] a', false, '1. [ ] a'],
    ['  - [ ] a', true, '  - [x] a'],
    ['> - [ ] a', true, '> - [x] a'],
    ['> > 2) [ ] a', true, '> > 2) [x] a'],
    ['- - [ ] a', true, '- - [x] a'],
    ['- a [ ] b', true, '- a [ ] b'],
    ['> [ ] a', true, '> [ ] a'],
    ['- [ ](link)', true, '- [ ](link)']
  ])('%s -> %s', (line, checked, expected) => {
    expect(toggleTask(`x\n${line}\n- [ ] y`, 1, checked)).toBe(`x\n${expected}\n- [ ] y`)
  })
  test('lines out of range change nothing', () => {
    expect(toggleTask('- [ ] a', 5, true)).toBe('- [ ] a')
    expect(toggleTask('- [ ] a', -1, true)).toBe('- [ ] a')
  })
  test('is fast on hostile lines', () => {
    const line = '- '.repeat(20_000)
    const start = performance.now()
    expect(toggleTask(line, 0, true)).toBe(line)
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('resolveAsset', () => {
  const doc = '/Users/me/笔记/a.md'
  test.each([
    ['img/a b.png', 'md-asset://local/Users/me/%E7%AC%94%E8%AE%B0/img/a%20b.png'],
    ['./a%20b.png', 'md-asset://local/Users/me/%E7%AC%94%E8%AE%B0/a%20b.png'],
    ['../%E5%9B%BE.png?raw=true#x', 'md-asset://local/Users/me/%E5%9B%BE.png'],
    ['/abs/100%.png', 'md-asset://local/abs/100%25.png'],
    ['file:///abs/a.png', 'md-asset://local/abs/a.png'],
    ['https://a.com/x.png', 'https://a.com/x.png'],
    ['//a.com/x.png', 'https://a.com/x.png'],
    ['data:image/png;base64,AA', 'data:image/png;base64,AA'],
    ['ftp://a/x.png', null],
    ['', null]
  ])('%s', (src, expected) => {
    expect(resolveAsset(src, doc)).toBe(expected)
  })
  test('relative paths need a saved document', () => {
    expect(resolveAsset('a.png', null)).toBeNull()
    expect(resolveAsset('/a.png', null)).toBe('md-asset://local/a.png')
  })
  test.each([
    ['img/a.png', 'C%3A/%E7%AC%94%E8%AE%B0/img/a.png'],
    ['..%5Cimg%5Ca.png', 'C%3A/img/a.png'],
    ['../../../../a.png', 'C%3A/a.png'],
    ['/a.png', 'C%3A/a.png'],
    ['D:/x/a.png', 'D%3A/x/a.png'],
    ['file:///D:/x/a.png', 'D%3A/x/a.png'],
    // must not make Windows sign in to someone's server
    ['%5C%5Cevil%5Cshare%5Ca.png', 'C%3A/evil/share/a.png']
  ])('on Windows: %s', (src, expected) => {
    expect(resolveAsset(src, 'C:\\笔记\\a.md')).toBe(`md-asset://local/${expected}`)
  })
  test('documents on a network share stay on it', () => {
    expect(resolveAsset('img/a.png', '\\\\nas\\docs\\n\\a.md')).toBe('md-asset://local//nas/docs/n/img/a.png')
    expect(resolveAsset('../../../../evil/share/a.png', '\\\\nas\\docs\\n\\a.md')).toBe('md-asset://local//nas/docs/evil/share/a.png')
  })
  test('".." stops at the root', () => {
    expect(normalizePath('/a/../../../b/./c')).toBe('/b/c')
  })
})

describe('matchKeys', () => {
  const match = (a: string, b: string) => matchKeys([...a], [...b])
  test('edits keep everything around them', () => {
    expect(match('abc', 'abc')).toEqual([0, 1, 2])
    expect(match('abc', 'axc')).toEqual([0, -1, 2])
    expect(match('abc', 'aXbc')).toEqual([0, -1, 1, 2])
    expect(match('abc', 'ac')).toEqual([0, 2])
    expect(match('', 'ab')).toEqual([-1, -1])
  })
  test('kept items never cross', () => {
    expect(match('abcdef', 'fabXcde')).toEqual([-1, 0, 1, -1, 2, 3, 4])
    const result = match('aabbaacca', 'caabacbaa').filter((index) => index >= 0)
    expect(result).toEqual([...new Set(result)].sort((a, b) => a - b))
  })
})
