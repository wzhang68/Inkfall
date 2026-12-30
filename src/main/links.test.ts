import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pathsFromArgv } from './launch'
import { findLinkTarget } from './links'

let dir: string
let doc: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mdv-links-'))
  doc = join(dir, 'sub/doc.md')
  await mkdir(join(dir, 'sub'))
  for (const file of ['sub/doc.md', 'my 笔记.md', '100%.md', 'a%20b.md', 'x.pdf']) await writeFile(join(dir, file), '')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

it.each([
  ['../my%20%E7%AC%94%E8%AE%B0.md#%E4%B8%80', 'my 笔记.md', '一'],
  ['../my 笔记.md', 'my 笔记.md', ''],
  ['../my%20笔记#x', 'my 笔记.md', 'x'],
  ['../100%.md', '100%.md', ''],
  ['../a%20b.md', 'a%20b.md', ''],
  ['../100%.md?raw=1', '100%.md', ''],
  ['/sub/doc.md', 'sub/doc.md', ''],
  ['#here', 'sub/doc.md', 'here']
])('resolves %s', async (href, file, hash) => {
  expect(await findLinkTarget(doc, href, dir)).toEqual({ path: join(dir, file), hash, isMarkdown: true })
})

it('tells other files from missing ones and ignores URLs', async () => {
  expect(await findLinkTarget(doc, '../x.pdf', null)).toMatchObject({ isMarkdown: false })
  expect(await findLinkTarget(doc, '..', null)).toMatchObject({ isMarkdown: false })
  for (const href of ['nope.md', 'https://a.com/doc.md', 'file:///etc/hosts', '//host/doc.md', 'mailto:x@y.z']) {
    expect(await findLinkTarget(doc, href, null)).toBeNull()
  }
})

it('picks documents and folders out of argv', () => {
  expect(pathsFromArgv(['/app', '--flag', 'x.md', 'sub', 'x.pdf', '/nope', '/b.md'], dir, null)).toEqual([
    join(dir, 'x.md'),
    join(dir, 'sub'),
    '/b.md'
  ])
  expect(pathsFromArgv(['electron', '-r', 'loader.js', '.', 'x.md'], dir, dir)).toEqual([join(dir, 'x.md')])
})
