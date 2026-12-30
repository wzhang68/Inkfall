import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AccessControl } from './access'
import { cleanPath } from './paths'

let dir: string
let ws: string
let access: AccessControl
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mdv-access-'))
  ws = join(dir, 'ws')
  await mkdir(join(ws, 'sub'), { recursive: true })
  await mkdir(join(dir, 'ws-other'))
  for (const file of ['ws/a.md', 'ws/.env', 'ws/sub/b.md', 'secret.md', 'ws-other/c.md']) await writeFile(join(dir, file), '')
  access = new AccessControl()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

it('allows nothing by default', async () => {
  expect(await access.isFileAllowed(join(ws, 'a.md'))).toBe(false)
  expect(await access.isFolderAllowed(ws)).toBe(false)
  expect(await access.isDirectoryAllowed(ws)).toBe(false)
})

it('allows Markdown inside the workspace only', async () => {
  await access.setWorkspace(ws)
  expect(await access.isFileAllowed(join(ws, 'a.md'))).toBe(true)
  expect(await access.isFileAllowed(join(ws, 'sub/new.md'))).toBe(true)
  expect(await access.isFileAllowed(join(ws, '.env'))).toBe(false)
  expect(await access.isFileAllowed(join(dir, 'ws-other/c.md'))).toBe(false)
  expect(await access.isFileAllowed(`${ws}/../secret.md`)).toBe(false)
  await access.setWorkspace(null)
  expect(await access.isFileAllowed(join(ws, 'a.md'))).toBe(false)
})

it('is not fooled by symlinks', async () => {
  await symlink(join(dir, 'secret.md'), join(ws, 'link.md'))
  await symlink(dir, join(ws, 'out'))
  await symlink(join(ws, '.env'), join(ws, 'env.md'))
  await access.setWorkspace(ws)
  expect(await access.isFileAllowed(join(ws, 'link.md'))).toBe(false)
  expect(await access.isFileAllowed(join(ws, 'env.md'))).toBe(false)
  expect(await access.isFileAllowed(join(ws, 'out/secret.md'))).toBe(false)
  expect(await access.isFileAllowed(join(ws, 'out/new.md'))).toBe(false)
  expect(await access.isDirectoryAllowed(join(ws, 'out'))).toBe(false)
  expect(await access.isEntryAllowed(join(ws, 'out/secret.md'), false)).toBe(false)
  expect(await access.isImageDirAllowed(join(ws, 'a.md'), join(ws, 'out/assets'))).toBe(false)
})

it('grants a single file through any spelling of its path', async () => {
  await symlink(ws, join(dir, 'alias'))
  await access.grantFile(join(dir, 'alias/a.md'))
  expect(await access.isFileAllowed(join(ws, 'a.md'))).toBe(true)
  expect(await access.isFileAllowed(join(ws, 'sub/b.md'))).toBe(false)
})

it('keeps a grant when a symlinked file is replaced or missing', async () => {
  const link = join(dir, 'notes.md')
  await symlink(join(ws, 'a.md'), link)
  await access.grantFile(link)
  await rm(link)
  expect(await access.isFileAllowed(link)).toBe(true)
  await writeFile(link, 'regular now')
  expect(await access.isFileAllowed(link)).toBe(true)
})

it('moves grants along with a renamed folder', async () => {
  await access.setWorkspace(ws)
  await access.grantFile(join(ws, 'sub/b.md'))
  await rename(join(ws, 'sub'), join(ws, 'renamed'))
  await access.moveGrants(join(ws, 'sub'), join(ws, 'renamed'))
  await access.setWorkspace(null)
  expect(await access.isFileAllowed(join(ws, 'renamed/b.md'))).toBe(true)
})

it('protects the workspace folder itself and limits images to the document or workspace', async () => {
  await access.setWorkspace(ws)
  expect(await access.isEntryAllowed(ws, true)).toBe(false)
  expect(await access.isEntryAllowed(join(ws, 'sub'), true)).toBe(true)
  expect(await access.isEntryAllowed(join(ws, '.env'), false)).toBe(false)
  expect(await access.isImageDirAllowed(join(ws, 'sub/b.md'), join(ws, 'assets'))).toBe(true)
  expect(await access.isImageDirAllowed(join(ws, 'a.md'), join(dir, 'assets'))).toBe(false)
  expect(await access.isImageDirAllowed(join(dir, 'secret.md'), join(dir, 'assets'))).toBe(true)
})

it('normalises paths from IPC and rejects anything else', () => {
  expect(cleanPath('/a/b/../c.md')).toBe('/a/c.md')
  for (const bad of ['a.md', '', '/a\0.md', null, 3, {}]) expect(() => cleanPath(bad)).toThrow(TypeError)
})
