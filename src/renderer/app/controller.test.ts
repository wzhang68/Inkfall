// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Api, type DictationEvent, type FileData, type Session } from '@shared/types'
import type { EditorHandle } from '../editor/types'
import type { PreviewHandle } from '../preview/types'
import { Controller } from './controller'
import { Store } from './store'

type Handler<T> = (e: T) => void

/** In-memory disk + API, enough to exercise the controller's file logic. */
function setup(files: Record<string, string> = {}, session: Session | null = null) {
  const disk = new Map(Object.entries(files).map(([p, content]) => [p, { content, mtimeMs: 1 }]))
  let clock = 1
  const on: { file?: Handler<{ path: string; kind: 'changed' | 'deleted' }>; close?: () => void; dictation?: Handler<DictationEvent> } = {}
  const saved: Session[] = []
  const answers: number[] = []
  const none = async (): Promise<never[]> => []

  const api = {
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async () => DEFAULT_SETTINGS,
    loadSession: async () => session,
    saveSession: vi.fn(async (s: Session) => { saved.push(s) }),
    getRecentFiles: none,
    watchFiles: vi.fn(async () => {}),
    onCommand: () => () => {}, onOpenPath: () => () => {}, onTreeChanged: () => () => {},
    onDictation: (cb: typeof on.dictation) => { on.dictation = cb; return () => {} },
    startDictation: vi.fn(async () => {}), stopDictation: vi.fn(), cancelDictation: vi.fn(),
    onFileChanged: (cb: typeof on.file) => { on.file = cb; return () => {} },
    onBeforeClose: (cb: () => void) => { on.close = cb; return () => {} },
    closeReady: vi.fn(), rendererReady: vi.fn(), setTitle: vi.fn(),
    confirm: vi.fn(async () => answers.shift() ?? -1),
    saveFileDialog: vi.fn(async (): Promise<string | null> => null),
    readFile: vi.fn(async (path: string) => {
      const f = disk.get(path)
      if (!f) return { ok: false, error: 'not-found', message: '' }
      const value: FileData = { path, name: path.split('/').pop()!, content: f.content, eol: '\n', bom: false, mtimeMs: f.mtimeMs }
      return { ok: true, value }
    }),
    writeFile: vi.fn(async ({ path, content, expectedMtimeMs }: { path: string; content: string; expectedMtimeMs: number | null }) => {
      if (expectedMtimeMs !== null && disk.get(path)?.mtimeMs !== expectedMtimeMs) return { ok: false, error: 'conflict', message: '' }
      disk.set(path, { content, mtimeMs: ++clock })
      return { ok: true, value: { mtimeMs: clock } }
    }),
    rename: async (path: string, name: string) => ({ ok: true, value: path.replace(/[^/]+$/, name) })
  }

  const text = new Map<string, string>()
  const store = new Store()
  const editor = {
    openDoc: (id: string, c: string) => text.set(id, c),
    closeDoc: (id: string) => text.delete(id),
    switchTo() {}, getContent: (id: string) => text.get(id) ?? '', getCursor: () => 0,
    replaceContent(id: string, c: string, o?: { silent?: boolean }) {
      text.set(id, c)
      if (!o?.silent) app.onChange(id, c)
    },
    insertText(id: string, c: string) {
      text.set(id, (text.get(id) ?? '') + c)
      app.onChange(id, text.get(id)!)
    },
    exec() {}, scrollToLine() {}, getTopLine: () => 0, revealLine() {}, updateSettings() {}, setDark() {}, focus() {}, refresh() {}, destroy() {}
  } satisfies EditorHandle
  const preview = {
    render: async () => {}, scrollToLine() {}, scrollToSlug() {}, getTopLine: () => 0, updateSettings() {}, setDark() {}, destroy() {}
  } satisfies PreviewHandle
  const app = new Controller(api as unknown as Api, store, {
    extractOutline: () => [], toggleTask: (s) => s, exportDocument: async () => '', copyableHtml: async () => '',
    countWords: () => ({ words: 0, withPunctuation: 0, cjk: 0, latin: 0, chars: 0, paragraphs: 0, minutes: 0 })
  })

  return {
    app, api, store, disk, saved, answers, on,
    start: () => app.start(editor, preview),
    type: (id: string, c: string) => { text.set(id, c); app.onChange(id, c) },
    text: (id: string) => text.get(id),
    external: (path: string, content: string) => { disk.set(path, { content, mtimeMs: ++clock }); on.file!({ path, kind: 'changed' }) },
    doc: (id: string) => store.get().docs.find((d) => d.id === id)
  }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

describe('Controller', () => {
  let t: ReturnType<typeof setup>
  let id: string
  beforeEach(async () => {
    t = setup({ '/d/a.md': 'one' })
    await t.start()
    id = (await t.app.openPath('/d/a.md'))!
  })

  it('opens a file once even when asked twice at the same time', async () => {
    const [a, b] = await Promise.all([t.app.openPath('/d/a.md'), t.app.openPath('/d/a.md')])
    expect(a).toBe(id)
    expect(b).toBe(id)
    expect(t.store.get().docs).toHaveLength(1)
  })

  it('tracks dirty state and clears it when the text returns to the saved version', async () => {
    t.type(id, 'two')
    expect(t.doc(id)!.dirty).toBe(true)
    t.type(id, 'one')
    expect(t.doc(id)!.dirty).toBe(false)
  })

  it('stays dirty when the user types while a save is running', async () => {
    t.type(id, 'two')
    const p = t.app.save(id)
    await Promise.resolve()
    t.type(id, 'three')
    await p
    expect(t.doc(id)!.dirty).toBe(t.disk.get('/d/a.md')!.content !== 'three')
    await t.app.save(id)
    expect(t.disk.get('/d/a.md')!.content).toBe('three')
    expect(t.doc(id)!.dirty).toBe(false)
  })

  it('reloads silently when a clean file changes on disk', async () => {
    t.external('/d/a.md', 'outside')
    await settle()
    expect(t.text(id)).toBe('outside')
    expect(t.doc(id)).toMatchObject({ dirty: false, disk: 'ok' })
  })

  it('never replaces unsaved text when the file changes on disk', async () => {
    t.type(id, 'mine')
    t.external('/d/a.md', 'theirs')
    await settle()
    expect(t.text(id)).toBe('mine')
    expect(t.doc(id)!.disk).toBe('changed')

    t.answers.push(2)
    expect(await t.app.save(id)).toBe(false)
    expect(t.disk.get('/d/a.md')!.content).toBe('theirs')

    await t.app.keepMine(id)
    expect(await t.app.save(id)).toBe(true)
    expect(t.disk.get('/d/a.md')!.content).toBe('mine')
  })

  it('saves without asking when the file was only touched', async () => {
    t.type(id, 'mine')
    t.disk.set('/d/a.md', { content: 'one', mtimeMs: 99 })
    expect(await t.app.save(id)).toBe(true)
    expect(t.api.confirm).not.toHaveBeenCalled()
  })

  it('keeps the text of a deleted file and recreates it on save', async () => {
    t.disk.delete('/d/a.md')
    t.on.file!({ path: '/d/a.md', kind: 'deleted' })
    expect(t.doc(id)).toMatchObject({ dirty: true, disk: 'deleted' })
    expect(await t.app.save(id)).toBe(true)
    expect(t.disk.get('/d/a.md')!.content).toBe('one')
  })

  it('keeps the tab when closing is cancelled or the save fails', async () => {
    t.type(id, 'two')
    t.answers.push(2)
    expect(await t.app.closeTab(id)).toBe(false)
    const untitled = t.app.newDoc('draft')
    t.answers.push(0) // "save", but the save dialog is cancelled
    expect(await t.app.closeTab(untitled)).toBe(false)
    expect(t.store.get().docs).toHaveLength(2)
  })

  it('follows a rename, also when the watcher reported the old path first', async () => {
    t.on.file!({ path: '/d/a.md', kind: 'deleted' })
    await t.app.rename('/d/a.md', 'b.md')
    expect(t.doc(id)).toMatchObject({ path: '/d/b.md', name: 'b.md', disk: 'ok', dirty: false })
  })

  it('replaces an untouched blank tab', async () => {
    const s = setup({ '/d/a.md': 'one' })
    await s.start()
    s.app.newDoc()
    await s.app.openPath('/d/a.md')
    expect(s.store.get().docs.map((d) => d.name)).toEqual(['a.md'])
  })

  it('flushes unsaved text to the session before closing', async () => {
    t.type(id, 'two')
    t.on.close!()
    await settle()
    expect(t.saved.at(-1)!.tabs[0]).toMatchObject({ path: '/d/a.md', draft: 'two' })
    expect(t.api.closeReady).toHaveBeenCalled()
  })
})

describe('dictation', () => {
  const begin = async () => {
    const t = setup({ '/d/a.md': 'one ', '/d/b.md': 'b' })
    await t.start()
    const id = (await t.app.openPath('/d/a.md'))!
    t.app.startDictation('toggle')
    return { t, id }
  }

  it('inserts cleaned-up text into the document it was started in', async () => {
    const { t, id } = await begin()
    t.on.dictation!({ type: 'listening', onDevice: true })
    await t.app.openPath('/d/b.md')
    t.app.finishDictation()
    expect(t.api.stopDictation).toHaveBeenCalled()
    t.on.dictation!({ type: 'final', text: '嗯，今天写Markdown。' })
    expect(t.text(id)).toBe('one 今天写 Markdown。')
    expect(t.store.get().dictation).toBeNull()
  })
  it('leaves languages alone that the clean-up does not know', async () => {
    const { t, id } = await begin()
    await t.app.updateSettings({ dictationLanguage: 'es-MX' })
    t.on.dictation!({ type: 'final', text: ' Llevaría a María a la escuela. ' })
    expect(t.text(id)).toBe('one Llevaría a María a la escuela.')
  })
  it('keeps recognised words when the session breaks', async () => {
    const { t, id } = await begin()
    t.on.dictation!({ type: 'partial', text: '说到一半' })
    t.on.dictation!({ type: 'error', error: 'failed', message: 'x' })
    expect(t.text(id)).toBe('one 说到一半')
    expect(t.store.get().toasts).toHaveLength(1)
  })
  it('puts the text in a new tab if the document was closed', async () => {
    const { t, id } = await begin()
    t.on.dictation!({ type: 'listening', onDevice: true })
    await t.app.closeTab(id)
    t.on.dictation!({ type: 'final', text: '还在' })
    expect(t.text(t.store.get().activeId!)).toBe('还在')
  })
  it('ignores late events after cancel', async () => {
    const { t, id } = await begin()
    t.app.cancelDictation()
    t.on.dictation!({ type: 'final', text: '不要' })
    expect(t.text(id)).toBe('one ')
  })
})

it('announces the preview that is built again in another language', async () => {
  const t = setup({ '/d/a.md': 'a' })
  await t.start()
  await t.app.openPath('/d/a.md')
  const { outline } = t.store.get()
  await t.app.updateSettings({ autoSave: true })
  expect(t.store.get().outline).toBe(outline)
  await t.app.updateSettings({ language: 'ko' })
  expect(t.store.get().outline).not.toBe(outline)
  await t.app.updateSettings({ language: 'zh' })
})

describe('session restore', () => {
  const tab = { id: 'x', path: '/d/a.md', name: 'a.md', eol: '\n' as const, bom: false, cursor: 0 }
  const session = (over: object): Session => ({
    tabs: [{ ...tab, draft: null, mtimeMs: 1, ...over }],
    activeId: 'x', folder: null, viewMode: 'split', sidebarVisible: true, splitRatio: 0.5
  })

  it('restores a draft on top of an unchanged file', async () => {
    const t = setup({ '/d/a.md': 'one' }, session({ draft: 'mine' }))
    await t.start()
    expect(t.text('x')).toBe('mine')
    expect(t.doc('x')).toMatchObject({ dirty: true, disk: 'ok' })
  })
  it('flags a draft whose file changed meanwhile', async () => {
    const t = setup({ '/d/a.md': 'new' }, session({ draft: 'mine', mtimeMs: 0 }))
    await t.start()
    expect(t.doc('x')).toMatchObject({ dirty: true, disk: 'changed' })
  })
  it('keeps the draft of a file that is gone, drops clean tabs that are gone', async () => {
    const kept = setup({}, session({ draft: 'mine' }))
    await kept.start()
    expect(kept.text('x')).toBe('mine')
    expect(kept.doc('x')).toMatchObject({ disk: 'deleted' })
    const gone = setup({}, session({}))
    await gone.start()
    expect(gone.store.get().docs).toHaveLength(0)
  })
})
