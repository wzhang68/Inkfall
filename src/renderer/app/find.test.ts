// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { findRanges } from './findRanges'
import { fuzzy } from './fuzzy'

describe('findRanges', () => {
  const find = (html: string, q: string): string[] => {
    const el = document.createElement('div')
    el.innerHTML = html
    return findRanges(el, q).map((r) => r.toString())
  }
  it('matches across inline elements but not across blocks', () => {
    expect(find('<p>he<b>ll</b>o Hello</p>', 'hello')).toEqual(['hello', 'Hello'])
    expect(find('<p>he</p><p>llo</p>', 'hello')).toEqual([])
  })
  it('finds Chinese and ignores buttons', () => {
    expect(find('<p>中文<em>搜索</em></p><button>中文搜索</button>', '文搜')).toEqual(['文搜'])
  })
})

describe('fuzzy', () => {
  it('prefers whole matches to scattered ones', () => {
    expect(fuzzy('read', 'readme.md')!.score).toBeGreaterThan(fuzzy('read', 'r-e-a-d.md')!.score)
    expect(fuzzy('xyz', 'readme.md')).toBeNull()
  })
  it('reports positions for highlighting', () => {
    expect(fuzzy('笔记', '我的笔记.md')!.positions).toEqual([2, 3])
  })
})
