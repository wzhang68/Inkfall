import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@shared/types'
import { atomicWrite, readTextFile } from './files'
import { FileWatcher, FolderWatcher, type FileEvent } from './watcher'

let dir: string
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'mdv-watch-')))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const waitFor = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 4000, interval: 20 })

describe('FileWatcher', () => {
  let events: FileEvent[]
  let watcher: FileWatcher
  let path: string
  beforeEach(async () => {
    events = []
    watcher = new FileWatcher((event) => events.push(event))
    path = join(dir, 'a.md')
    await writeFile(path, 'one')
    await watcher.watch([path])
    await sleep(50)
  })
  afterEach(() => watcher.close())

  it('sees saves by rename, repeatedly', async () => {
    for (const round of [1, 2]) {
      await writeFile(join(dir, 'tmp'), `round ${round}`)
      await rename(join(dir, 'tmp'), path)
      await waitFor(() => expect(events).toHaveLength(round))
    }
    expect(events[0]).toEqual({ path, kind: 'changed' })
  })

  it('reports deletion and reappearance', async () => {
    await rm(path)
    await waitFor(() => expect(events).toEqual([{ path, kind: 'deleted' }]))
    await writeFile(path, 'back')
    await waitFor(() => expect(events[1]).toEqual({ path, kind: 'changed' }))
  })

  it('reports delete-and-rewrite as one change', async () => {
    await rm(path)
    await sleep(200)
    await writeFile(path, 'two')
    await sleep(900)
    expect(events).toEqual([{ path, kind: 'changed' }])
  })

  it('stays silent about own writes and neighbours', async () => {
    for (let i = 0; i < 5; i++) {
      await watcher.duringWrite(path, () => atomicWrite(path, `v${i}`), (mtimeMs) => mtimeMs)
      await sleep(60)
    }
    await writeFile(join(dir, 'other.md'), '')
    await sleep(400)
    expect(events).toEqual([])
  })

  it('notices a change made between reading and watching', async () => {
    const other = join(dir, 'b.md')
    await writeFile(other, 'one')
    const file = await readTextFile(other)
    if (file.ok) watcher.noteRead(other, file.value.mtimeMs)
    await sleep(10)
    await writeFile(other, 'two')
    await watcher.watch([path, other])
    await waitFor(() => expect(events).toEqual([{ path: other, kind: 'changed' }]))
  })

  it('follows symlinks and own renames', async () => {
    await mkdir(join(dir, 'real'))
    await writeFile(join(dir, 'real/t.md'), '')
    const link = join(dir, 'link.md')
    await symlink(join(dir, 'real/t.md'), link)
    await watcher.watch([link])
    await sleep(50)
    await writeFile(join(dir, 'real/t.md'), 'changed')
    await waitFor(() => expect(events).toEqual([{ path: link, kind: 'changed' }]))

    const moved = join(dir, 'moved.md')
    await rename(link, moved)
    await watcher.renamed(link, moved)
    await sleep(700)
    expect(events).toHaveLength(1)
    await writeFile(moved, 'again')
    await waitFor(() => expect(events[1]).toEqual({ path: moved, kind: 'changed' }))
  })
})

describe('FolderWatcher', () => {
  it('reports structural changes only', async () => {
    await writeFile(join(dir, 'a.md'), '')
    const trees: TreeNode[] = []
    const watcher = new FolderWatcher(dir, (tree) => trees.push(tree))
    expect((await watcher.start()).children).toHaveLength(1)
    await writeFile(join(dir, 'a.md'), 'content')
    await mkdir(join(dir, '.git'))
    await writeFile(join(dir, '.git/x.md'), '')
    await sleep(600)
    expect(trees).toEqual([])
    await mkdir(join(dir, 'sub/deep'), { recursive: true })
    await writeFile(join(dir, 'sub/deep/b.md'), '')
    await waitFor(() => expect(trees.at(-1)?.children?.map((node) => node.name)).toEqual(['sub', 'a.md']))
    watcher.close()
  })
})
