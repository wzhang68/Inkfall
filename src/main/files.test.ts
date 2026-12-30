import { execFileSync } from 'node:child_process'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WriteRequest } from '@shared/types'
import { atomicWrite, createMarkdownFile, imageDirectory, MAX_FILE_SIZE, readTextFile, renameEntry, writeImage, writeTextFile } from './files'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mdv-files-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const request = (path: string, content: string, extra: Partial<WriteRequest> = {}): WriteRequest => ({
  path,
  content,
  eol: '\n',
  bom: false,
  expectedMtimeMs: null,
  ...extra
})

async function read(path: string) {
  const result = await readTextFile(path)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe('reading and writing text', () => {
  it.each([
    ['LF', 'a\nb\n'],
    ['CRLF', 'a\r\nb\r\n'],
    ['BOM and CRLF', '\uFEFFa\r\n中文\r\n'],
    ['no newline', 'a'],
    ['empty', '']
  ])('round-trips %s byte for byte', async (_name, original) => {
    const path = join(dir, 'a.md')
    await writeFile(path, original)
    const file = await read(path)
    expect(file.content).not.toMatch(/\r|\uFEFF/)
    const result = await writeTextFile(request(path, file.content, { ...file, expectedMtimeMs: file.mtimeMs }))
    expect(result.ok).toBe(true)
    expect(await readFile(path, 'utf8')).toBe(original)
  })

  it('uses the more frequent line ending of a mixed file', async () => {
    const path = join(dir, 'a.md')
    await writeFile(path, 'a\r\nb\r\nc\nd')
    expect(await read(path)).toMatchObject({ eol: '\r\n', content: 'a\nb\nc\nd' })
  })

  it('reports why a file cannot be read', async () => {
    await writeFile(join(dir, 'latin1.md'), Buffer.from([0x63, 0x61, 0x66, 0xe9]))
    await writeFile(join(dir, 'utf16.md'), Buffer.from('ab', 'utf16le'))
    await writeFile(join(dir, 'big.md'), Buffer.alloc(MAX_FILE_SIZE + 1, 'a'))
    expect(await readTextFile(join(dir, 'latin1.md'))).toMatchObject({ error: 'not-utf8' })
    expect(await readTextFile(join(dir, 'utf16.md'))).toMatchObject({ error: 'not-utf8' })
    expect(await readTextFile(join(dir, 'big.md'))).toMatchObject({ error: 'too-large' })
    expect(await readTextFile(join(dir, 'missing.md'))).toMatchObject({ error: 'not-found' })
    expect(await readTextFile(dir)).toMatchObject({ error: 'io' })
  })
})

describe('conflicts', () => {
  it('refuses to overwrite a newer version unless told to', async () => {
    const path = join(dir, 'a.md')
    await writeFile(path, 'old')
    const { mtimeMs } = await read(path)
    await writeFile(path, 'theirs')
    await utimes(path, new Date(), new Date(mtimeMs + 5000))
    expect(await writeTextFile(request(path, 'mine', { expectedMtimeMs: mtimeMs }))).toMatchObject({ error: 'conflict' })
    expect(await readFile(path, 'utf8')).toBe('theirs')
    expect(await writeTextFile(request(path, 'mine'))).toMatchObject({ ok: true })
    expect(await readFile(path, 'utf8')).toBe('mine')
  })

  it('treats a deleted file as a conflict, and recreates it when forced', async () => {
    const path = join(dir, 'a.md')
    expect(await writeTextFile(request(path, 'x', { expectedMtimeMs: 1 }))).toMatchObject({ error: 'conflict' })
    expect(await readdir(dir)).toEqual([])
    expect(await writeTextFile(request(path, 'x'))).toMatchObject({ ok: true })
  })

  it('returns the mtime to expect for the next write', async () => {
    const path = join(dir, 'a.md')
    let expectedMtimeMs: number | null = null
    for (const content of ['1', '2', '3']) {
      const result = await writeTextFile(request(path, content, { expectedMtimeMs }))
      if (!result.ok) throw new Error(result.error)
      expectedMtimeMs = result.value.mtimeMs
      expect((await stat(path)).mtimeMs).toBe(expectedMtimeMs)
    }
  })
})

describe('atomicWrite', () => {
  it('keeps permissions and leaves no temp file', async () => {
    const path = join(dir, 'a.md')
    await writeFile(path, 'a longer text than the new one')
    await chmod(path, 0o640)
    await atomicWrite(path, 'b')
    expect((await stat(path)).mode & 0o777).toBe(0o640)
    expect(await readFile(path, 'utf8')).toBe('b')
    expect(await readdir(dir)).toEqual(['a.md'])
  })

  it('writes through symlinks', async () => {
    await mkdir(join(dir, 'real'))
    const target = join(dir, 'real', 'a.md')
    const link = join(dir, 'link.md')
    await writeFile(target, 'a')
    await symlink(target, link)
    await atomicWrite(link, 'b')
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect(await readFile(target, 'utf8')).toBe('b')
  })

  it('does not replace a read-only file', async () => {
    const path = join(dir, 'a.md')
    await writeFile(path, 'a')
    await chmod(path, 0o444)
    expect(await writeTextFile(request(path, 'b'))).toMatchObject({ error: 'io' })
    expect(await readFile(path, 'utf8')).toBe('a')
    expect(await readdir(dir)).toEqual(['a.md'])
  })

  it.runIf(process.platform === 'darwin')('keeps extended attributes such as Finder tags', async () => {
    const path = join(dir, 'a.md')
    await writeFile(path, 'a')
    execFileSync('xattr', ['-w', 'com.example.tag', 'red', path])
    expect(await writeTextFile(request(path, 'b'))).toMatchObject({ ok: true })
    expect(execFileSync('xattr', ['-p', 'com.example.tag', path], { encoding: 'utf8' }).trim()).toBe('red')
  })
})

describe('createMarkdownFile', () => {
  it('adds an extension if there is none and never overwrites', async () => {
    expect(await createMarkdownFile(dir, ' v1.2 笔记 ')).toEqual({ ok: true, value: join(dir, 'v1.2 笔记.md') })
    await writeFile(join(dir, 'a.markdown'), 'keep')
    expect(await createMarkdownFile(dir, 'a.markdown')).toMatchObject({ error: 'exists' })
    expect(await readFile(join(dir, 'a.markdown'), 'utf8')).toBe('keep')
  })

  it.each(['', '  ', '.', '..', '.hidden', 'a/b', '../a', 'a:b', 'a\0b', 'x'.repeat(253)])('rejects %j', async (name) => {
    expect(await createMarkdownFile(dir, name)).toMatchObject({ error: 'invalid-name' })
    expect(await readdir(dir)).toEqual([])
  })
})

describe('renameEntry', () => {
  it('keeps the extension and does not overwrite', async () => {
    await writeFile(join(dir, 'a.md'), 'a')
    await writeFile(join(dir, 'b.md'), 'b')
    expect(await renameEntry(join(dir, 'a.md'), 'b')).toMatchObject({ error: 'exists' })
    expect(await renameEntry(join(dir, 'a.md'), '../c')).toMatchObject({ error: 'invalid-name' })
    expect(await renameEntry(join(dir, 'a.md'), 'c')).toEqual({ ok: true, value: join(dir, 'c.md') })
    expect(await renameEntry(join(dir, 'c.md'), 'd.markdown')).toEqual({ ok: true, value: join(dir, 'd.markdown') })
    expect((await readdir(dir)).sort()).toEqual(['b.md', 'd.markdown'])
  })

  it('can change only the letter case', async () => {
    await writeFile(join(dir, 'readme.md'), '')
    expect(await renameEntry(join(dir, 'readme.md'), 'README.md')).toMatchObject({ ok: true })
    expect(await readdir(dir)).toEqual(['README.md'])
  })

  it('renames folders without adding an extension', async () => {
    await mkdir(join(dir, 'a'))
    expect(await renameEntry(join(dir, 'a'), 'b')).toEqual({ ok: true, value: join(dir, 'b') })
  })
})

describe('writeImage', () => {
  const bytes = new Uint8Array([1, 2, 3])

  it('picks a free name and returns an encoded relative path', async () => {
    const doc = join(dir, 'a.md')
    const assets = imageDirectory(doc, 'my assets')!
    expect(await writeImage(doc, assets, '图 (1).png', bytes)).toEqual({ ok: true, value: 'my%20assets/%E5%9B%BE%20%281%29.png' })
    expect(await writeImage(doc, assets, '图 (1).png', bytes)).toMatchObject({ value: 'my%20assets/%E5%9B%BE%20%281%29-1.png' })
    expect((await readdir(assets)).length).toBe(2)
  })

  it('sanitises names and rejects other file types', async () => {
    const doc = join(dir, 'a.md')
    expect(await writeImage(doc, dir, '../../evil.png', bytes)).toEqual({ ok: true, value: '-..-evil.png' })
    expect(await writeImage(doc, dir, 'x'.repeat(400) + '.png', bytes)).toMatchObject({ ok: true })
    expect(await writeImage(doc, dir, 'run.sh', bytes)).toMatchObject({ error: 'io' })
    expect(imageDirectory(doc, '/etc')).toBeNull()
  })
})
