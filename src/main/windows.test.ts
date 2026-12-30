import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { posix } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const looked: string[] = []
const failures: string[] = []
vi.mock('node:path', async (original) => {
  const { win32 } = await original<typeof import('node:path')>()
  return { ...win32, default: win32 }
})
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    stat: async (path: string) => {
      looked.push(path)
      if (path.endsWith('.md')) return { isFile: () => true }
      throw new Error()
    },
    rename: async (from: string, to: string) => {
      const code = failures.shift()
      if (code) throw Object.assign(new Error(code), { code })
      return fs.rename(from, to)
    }
  }
})
vi.mock('electron', () => ({ app: { isPackaged: true }, Menu: {} }))

const { AccessControl } = await import('./access')
const { patientRename } = await import('./files')
const { pathsFromArgv } = await import('./launch')
const { findLinkTarget } = await import('./links')
const { menuTemplate } = await import('./menu')
const { cleanPath, invalidNameReason, isInside, safeName } = await import('./paths')
const { validateSession } = await import('./store')

afterEach(() => {
  looked.length = 0
  failures.length = 0
})

it('checks paths the Windows way', async () => {
  expect(cleanPath('C:\\n\\..\\m\\a.md')).toBe('C:\\m\\a.md')
  expect(isInside('C:\\Notes', 'c:\\notes\\a.md')).toBe(true)
  expect(isInside('C:\\Notes', 'D:\\notes\\a.md')).toBe(false)
  expect(isInside('C:\\Notes', 'C:\\Notes2\\a.md')).toBe(false)
  const access = new AccessControl()
  await access.setWorkspace('C:\\ws')
  expect(await access.isFileAllowed('C:\\ws\\sub\\a.md')).toBe(true)
  expect(await access.isFileAllowed('C:\\other\\a.md')).toBe(false)
  expect(pathsFromArgv(['app.exe', '--flag', 'C:\\n\\a.md'], 'C:\\', null)).toEqual(['C:\\n\\a.md'])
  expect(validateSession({ tabs: [{ id: '1', path: 'C:\\n\\a.md' }] })?.tabs[0]).toMatchObject({ path: 'C:\\n\\a.md', name: 'a.md' })
})

it('follows links without contacting other servers', async () => {
  expect((await findLinkTarget('C:\\n\\a.md', 'sub/b.md', null))?.path).toBe('C:\\n\\sub\\b.md')
  expect((await findLinkTarget('\\\\nas\\docs\\a.md', 'b.md', null))?.path).toBe('\\\\nas\\docs\\b.md')
  looked.length = 0
  for (const href of ['%5C%5Cevil%5Cshare%5Cx.md', '/\\evil\\share\\x.md', '\\\\evil\\share\\x.md']) {
    await findLinkTarget('C:\\n\\a.md', href, null)
  }
  // The undecoded spelling is a harmless local file name.
  expect(looked.filter((path) => !path.startsWith('C:\\n\\'))).toEqual([])
})

it('refuses names Windows cannot store', () => {
  for (const name of ['a?.md', 'con.md', 'NUL', 'a.', 'a ', '<x>']) {
    expect(invalidNameReason(name, true)).not.toBeNull()
    expect(invalidNameReason(safeName(name, true), true)).toBeNull()
  }
  expect(invalidNameReason('console.md', true)).toBeNull()
  expect(invalidNameReason('a?.md', false)).toBeNull()
})

it('retries a rename while a virus scanner holds the file', async () => {
  const dir = await mkdtemp(posix.join(tmpdir(), 'mdv-win-'))
  const [from, to] = [`${dir}/a`, `${dir}/b`]
  await writeFile(from, '')
  failures.push('EPERM', 'EBUSY')
  await patientRename(from, to, true)
  failures.push('EPERM')
  await expect(patientRename(to, from, false)).rejects.toThrow('EPERM')
  failures.push('ENOSPC')
  await expect(patientRename(to, from, true)).rejects.toThrow('ENOSPC')
  await rm(dir, { recursive: true })
})

it('has a menu without macOS items or voice input', () => {
  const text = JSON.stringify(menuTemplate([], { command() {}, openRecent() {}, clearRecent() {} }, false))
  expect(text).not.toMatch(/Cmd\+|语音|访达|services|unhide|"front"|"zoom"/)
  expect(text).toMatch(/资源管理器/)
  expect(text).toMatch(/"quit"/)
  expect(text).toMatch(/app\.settings/)
})
