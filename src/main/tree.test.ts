import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TreeNode } from '@shared/types'
import { buildTree, searchTree } from './tree'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mdv-tree-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

async function files(entries: Record<string, string | Uint8Array>): Promise<void> {
  for (const [name, content] of Object.entries(entries)) {
    await mkdir(dirname(join(dir, name)), { recursive: true })
    await writeFile(join(dir, name), content)
  }
}

const outline = (node: TreeNode): unknown => (node.children ? [node.name, node.children.map(outline)] : node.name)
const children = (node: TreeNode): unknown[] => (outline(node) as [string, unknown[]])[1]

describe('buildTree', () => {
  it('lists Markdown only, folders first, in natural order', async () => {
    await files({
      '10.md': '', '2.md': '', 'b.MARKDOWN': '', 'A.md': '', '张.md': '', '李.md': '', 'x.txt': '',
      'z/1.md': '', 'c/deep/er/n.md': '', 'empty/x.png': '',
      '.git/a.md': '', 'node_modules/p/README.md': '', '.hidden.md': ''
    })
    expect(children(await buildTree(dir))).toEqual([
      ['c', [['deep', [['er', ['n.md']]]]]],
      ['z', ['1.md']],
      '2.md', '10.md', '李.md', '张.md', 'A.md', 'b.MARKDOWN'
    ])
  })

  it('survives symlink cycles and hides links that lead outside', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'mdv-outside-'))
    await writeFile(join(outside, 'o.md'), '')
    await files({ 'docs/a.md': '' })
    await symlink(dir, join(dir, 'docs/loop'))
    await symlink(outside, join(dir, 'out'))
    await symlink(join(outside, 'o.md'), join(dir, 'o.md'))
    await symlink(join(dir, 'gone.md'), join(dir, 'dangling.md'))
    await symlink(join(dir, 'docs/a.md'), join(dir, 'README.md'))
    expect(children(await buildTree(dir))).toEqual([['docs', ['a.md']], 'README.md'])
    await rm(outside, { recursive: true })
  })

  it('rejects when the folder does not exist', async () => {
    await expect(buildTree(join(dir, 'nope'))).rejects.toThrow()
  })
})

describe('searchTree', () => {
  const search = async (query: string) => searchTree(await buildTree(dir), query)

  it('finds literal text regardless of case', async () => {
    await files({ 'a.md': 'x\r\nFoo (bar) foo\n', 'b.md': 'İİ (BAR)', 'c.txt': '(bar)', 'bad.md': new Uint8Array([0xff]) })
    const hits = await search('(bar)')
    expect(hits).toEqual([
      { path: join(dir, 'a.md'), line: 1, text: 'Foo (bar) foo', start: 4, end: 9 },
      { path: join(dir, 'b.md'), line: 0, text: 'İİ (BAR)', start: 3, end: 8 }
    ])
    expect(await search('foo')).toHaveLength(2)
    expect(await search('')).toEqual([])
    expect(await search('.*')).toEqual([])
  })

  it.each(['a-b', '[x]', '\\n', '$1 ^', '中文', '#', '/', '!&'])('escapes %j', async (query) => {
    await files({ 'a.md': `pre ${query} post` })
    expect(await search(query)).toMatchObject([{ start: 4, end: 4 + query.length }])
  })

  it('caps hits and shortens long lines around the match', async () => {
    await files({ 'a.md': 'x'.repeat(5000) + 'needle' + 'y'.repeat(5000), 'b.md': 'hit\n'.repeat(600) })
    const [hit] = await search('needle')
    expect(hit.text.length).toBeLessThan(500)
    expect(hit.text.slice(hit.start, hit.end)).toBe('needle')
    expect(await search('hit')).toHaveLength(500)
  })
})
