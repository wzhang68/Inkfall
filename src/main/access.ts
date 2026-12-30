import { realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { isInside, isMarkdown } from './paths'

/** Real path; parts that do not exist (yet, or any more) are kept as given. */
export async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await canonical(parent), basename(path))
  }
}

/** Where the entry itself lives: symlinks are resolved in the parent, not in the last segment. */
async function location(path: string): Promise<string> {
  return join(await canonical(dirname(path)), basename(path))
}

/**
 * Decides which paths the renderer may touch: files and folders the user picked, plus Markdown
 * files whose real path is inside the open workspace folder.
 */
export class AccessControl {
  private readonly files = new Set<string>()
  private readonly folders = new Set<string>()
  /** real path */
  private workspace: string | null = null

  async grantFile(path: string): Promise<void> {
    // The spelling the user chose stays valid even if the entry is later replaced (editors save
    // by rename, which turns a symlink into a file) or its volume is temporarily missing.
    for (const p of [resolve(path), await location(path), await canonical(path)]) this.files.add(p)
  }

  async grantFolder(path: string): Promise<void> {
    this.folders.add(resolve(path))
    this.folders.add(await canonical(path))
  }

  /** Whether the folder may become the workspace. */
  async isFolderAllowed(path: string): Promise<boolean> {
    if (this.folders.has(resolve(path))) return true
    const real = await canonical(path)
    return this.folders.has(real) || this.inWorkspace(real)
  }

  async setWorkspace(path: string | null): Promise<void> {
    this.workspace = path === null ? null : await canonical(path)
  }

  /** May the contents of this file be read and written? */
  async isFileAllowed(path: string): Promise<boolean> {
    if (await this.isFileGranted(path)) return true
    const real = await canonical(path)
    return isMarkdown(path) && isMarkdown(real) && this.inWorkspace(real)
  }

  /** May new entries be created in this directory? */
  async isDirectoryAllowed(path: string): Promise<boolean> {
    return this.inWorkspace(await canonical(path))
  }

  /** Images may go below the document's own folder or anywhere in the workspace. */
  async isImageDirAllowed(docPath: string, dir: string): Promise<boolean> {
    const real = await canonical(dir)
    return isInside(await canonical(dirname(docPath)), real) || this.inWorkspace(real)
  }

  /** May this entry be renamed or trashed? A symlink counts as itself, not as its target. */
  async isEntryAllowed(path: string, isDirectory: boolean): Promise<boolean> {
    const entry = await location(path)
    if (!isDirectory && (await this.isFileGranted(path))) return true
    return (isDirectory || isMarkdown(path)) && this.inWorkspace(entry) && entry !== this.workspace
  }

  /** Keeps access to open documents after they, or a folder above them, were renamed. */
  async moveGrants(from: string, to: string): Promise<void> {
    const pairs = [
      [resolve(from), resolve(to)],
      [await location(from), await location(to)]
    ]
    for (const file of [...this.files]) {
      for (const [oldPath, newPath] of pairs) {
        if (isInside(oldPath, file)) this.files.add(join(newPath, relative(oldPath, file)))
      }
    }
  }

  private async isFileGranted(path: string): Promise<boolean> {
    return (
      this.files.has(resolve(path)) ||
      this.files.has(await location(path)) ||
      this.files.has(await canonical(path))
    )
  }

  private inWorkspace(real: string): boolean {
    return this.workspace !== null && isInside(this.workspace, real)
  }
}
