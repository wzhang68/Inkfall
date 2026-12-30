import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, copyFile, lstat, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { t } from '@shared/i18n'
import type { Api, Eol, FileData, ReadError, Result, WriteError, WriteRequest } from '@shared/types'
import { errorCode, errorMessage, fail, ok } from './errors'
import { extensionOf, IMAGE_TYPES, invalidNameReason, isMarkdown, safeName } from './paths'

export const MAX_FILE_SIZE = 20 * 1024 * 1024

const BOM = '\uFEFF'

export class NotTextError extends Error {}
class ConflictError extends Error {}

export function decodeText(bytes: Uint8Array): { content: string; eol: Eol; bom: boolean } {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new NotTextError()
  }
  // Valid UTF-8, but in practice a binary file or UTF-16 without BOM.
  if (text.includes('\0')) throw new NotTextError()
  const bom = text.startsWith(BOM)
  if (bom) text = text.slice(1)
  const crlf = text.match(/\r\n/g)?.length ?? 0
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf
  return { content: text.replace(/\r\n?/g, '\n'), eol: crlf > lf ? '\r\n' : '\n', bom }
}

export function encodeText(content: string, eol: Eol, bom: boolean): string {
  const normalised = content.replace(/\r\n?/g, '\n')
  return (bom ? BOM : '') + (eol === '\r\n' ? normalised.replace(/\n/g, '\r\n') : normalised)
}

export async function readTextFile(path: string): Promise<Result<FileData, ReadError>> {
  try {
    const info = await stat(path)
    if (!info.isFile()) return fail('io', t('io.notRegular'))
    if (info.size > MAX_FILE_SIZE) return fail('too-large', t('io.tooLarge'))
    // mtime is taken before reading: if the file changes meanwhile, the next save reports a conflict.
    const decoded = decodeText(await readFile(path))
    return ok({ path, name: basename(path), ...decoded, mtimeMs: info.mtimeMs })
  } catch (error) {
    if (error instanceof NotTextError) return fail('not-utf8', t('io.notText'))
    if (errorCode(error) === 'ENOENT') return fail('not-found', t('io.ENOENT'))
    return fail('io', errorMessage(error))
  }
}

async function mtimeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

/** On Windows virus scanners and sync clients often hold a file for a moment, which makes renaming fail. */
export async function patientRename(from: string, to: string, windows = process.platform === 'win32'): Promise<void> {
  for (let delay = 20; ; delay *= 2) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (!windows || delay > 700 || !['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error) ?? '')) throw error
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

/** Copies a document including extended attributes (Finder tags) and ACLs, which Node cannot do. */
async function copyWithAttributes(from: string, to: string): Promise<void> {
  if (process.platform === 'darwin') {
    try {
      await promisify(execFile)('/bin/cp', ['-p', from, to])
      return
    } catch {
      // Some file systems do not support the attributes; the content matters more.
    }
  }
  await copyFile(from, to)
}

/**
 * Replaces a file atomically and returns its new mtime. Writes through symlinks and keeps
 * permissions; keepAttributes also preserves what the user may have attached to a document.
 * Throws ConflictError if expectedMtimeMs is not null and does not match the file on disk.
 */
export async function atomicWrite(
  path: string,
  data: string | Uint8Array,
  { expectedMtimeMs = null, keepAttributes = false }: { expectedMtimeMs?: number | null; keepAttributes?: boolean } = {}
): Promise<number> {
  const target = await realpath(path).catch((error) => {
    // Some Windows volumes (RAM disks, a few network drives) cannot resolve real paths at all.
    if (errorCode(error) === 'ENOENT' || process.platform === 'win32') return path
    throw error
  })
  const before = await mtimeOf(target)
  if (expectedMtimeMs !== null && before !== expectedMtimeMs) throw new ConflictError()
  // rename() would happily replace a read-only file.
  if (before !== null) await access(target, constants.W_OK)

  const temp = join(dirname(target), `.mdv-${randomUUID()}.tmp`)
  try {
    if (before !== null) {
      // Starting from a copy carries over the metadata.
      await (keepAttributes ? copyWithAttributes : copyFile)(target, temp)
    }
    const handle = await open(temp, before !== null ? 'r+' : 'wx')
    try {
      await handle.truncate(0)
      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    const { mtimeMs } = await stat(temp)
    if (expectedMtimeMs !== null && (await mtimeOf(target)) !== expectedMtimeMs) throw new ConflictError()
    await patientRename(temp, target)
    return mtimeMs
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

export async function writeTextFile(req: WriteRequest): Promise<Result<{ mtimeMs: number }, WriteError>> {
  try {
    const data = encodeText(req.content, req.eol, req.bom)
    return ok({ mtimeMs: await atomicWrite(req.path, data, { expectedMtimeMs: req.expectedMtimeMs, keepAttributes: true }) })
  } catch (error) {
    if (error instanceof ConflictError) return fail('conflict', t('io.conflict'))
    return fail('io', errorMessage(error))
  }
}

/** Creates an empty document. ".md" is added unless the name already has a Markdown extension. */
export async function createMarkdownFile(dir: string, name: string): ReturnType<Api['createFile']> {
  const trimmed = name.trim()
  const fileName = trimmed && !isMarkdown(trimmed) ? `${trimmed}.md` : trimmed
  const reason = invalidNameReason(fileName)
  if (reason) return fail('invalid-name', reason)
  const path = join(dir, fileName)
  try {
    await writeFile(path, '', { flag: 'wx' })
    return ok(path)
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return fail('exists', t('io.exists', { name: fileName }))
    return fail('io', errorMessage(error))
  }
}

/**
 * Renames a file or folder in place. A file keeps its extension unless the new name has it too or
 * uses another Markdown extension, so a document cannot vanish from the tree by accident.
 */
export async function renameEntry(path: string, newName: string): ReturnType<Api['rename']> {
  try {
    // As bigint: Windows file ids do not fit a number, and two rounded ones could look the same.
    const source = await lstat(path, { bigint: true })
    const extension = extname(path)
    let name = newName.trim()
    if (name && !source.isDirectory() && !isMarkdown(name) && extname(name) !== extension) name += extension
    const reason = invalidNameReason(name)
    if (reason) return fail('invalid-name', reason)

    const target = join(dirname(path), name)
    if (target === path) return ok(path)
    const existing = await lstat(target, { bigint: true }).catch(() => null)
    // Same inode: only the letter case changes on a case-insensitive volume.
    if (existing && !(existing.ino === source.ino && existing.dev === source.dev)) {
      return fail('exists', t('io.exists', { name }))
    }
    await patientRename(path, target)
    return ok(target)
  } catch (error) {
    return fail('io', errorMessage(error))
  }
}

/** Directory for a document's images, or null if the setting is not a relative path. */
export function imageDirectory(docPath: string, folder: string): string | null {
  return isAbsolute(folder) || folder.includes('\0') ? null : join(dirname(docPath), folder)
}

/** Writes an image to dir under a free name and returns the encoded path relative to the document. */
export async function writeImage(
  docPath: string,
  dir: string,
  suggestedName: string,
  data: Uint8Array
): ReturnType<Api['saveImage']> {
  if (!(extensionOf(suggestedName) in IMAGE_TYPES)) return fail('io', t('io.imageType'))
  const { name, ext } = parse(safeName(suggestedName))
  // 60 characters stay below the 255 byte limit in any script, with room for the suffix.
  const stem = [...name.replace(/^\.+/, '').trim()].slice(0, 60).join('') || 'image'
  try {
    await mkdir(dir, { recursive: true })
    for (let n = 0; ; n++) {
      const path = join(dir, `${stem}${n ? `-${n}` : ''}${ext}`)
      try {
        await writeFile(path, data, { flag: 'wx' })
      } catch (error) {
        if (errorCode(error) === 'EEXIST') continue
        await rm(path, { force: true })
        throw error
      }
      return ok(relative(dirname(docPath), path).split(sep).map(encodeSegment).join('/'))
    }
  } catch (error) {
    return fail('io', errorMessage(error))
  }
}

function encodeSegment(segment: string): string {
  // Parentheses would end a Markdown link destination early.
  return encodeURIComponent(segment).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
}
