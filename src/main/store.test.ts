import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Session } from '@shared/types'
import { restoreBounds, validateWindowState } from './bounds'
import { addRecent, initialSettings, JsonStore, pathList, validateSession, validateSettings, validateStoredSession } from './store'

describe('JsonStore', () => {
  let dir: string
  let file: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mdv-store-'))
    file = join(dir, 'x.json')
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('starts from defaults and sets a corrupt file aside', async () => {
    const store = new JsonStore(file, (raw) => validateSettings(raw))
    expect(await store.load()).toEqual(DEFAULT_SETTINGS)
    await writeFile(file, '{"theme":"da')
    expect(await store.load()).toEqual(DEFAULT_SETTINGS)
    expect(await readFile(`${file}.corrupt`, 'utf8')).toBe('{"theme":"da')
  })

  it('ends up with the last value of overlapping saves', async () => {
    const store = new JsonStore(file, pathList)
    await Promise.all([store.save(['/1']), store.save(['/2']), store.save(['/3'])])
    expect(await store.load()).toEqual(['/3'])
    expect(await readdir(dir)).toEqual(['x.json'])
  })
})

describe('validation', () => {
  it('repairs settings field by field', () => {
    expect(validateSettings({ theme: 'pink', editorFontSize: 1e9, lineNumbers: true, imageFolder: '/etc', dictationLanguage: '--help', x: 1 })).toEqual({
      ...DEFAULT_SETTINGS,
      editorFontSize: 48,
      lineNumbers: true
    })
    expect(validateSettings(null)).toEqual(DEFAULT_SETTINGS)
    const current = { ...DEFAULT_SETTINGS, theme: 'dark' as const }
    expect(validateSettings({ ...current, theme: 7 }, current).theme).toBe('dark')
  })

  const session: Session = {
    tabs: [{ id: '1', path: '/a.md', name: 'a.md', draft: 'unsaved', eol: '\r\n', bom: true, mtimeMs: 1.5, cursor: 3 }],
    activeId: '1',
    folder: '/docs',
    viewMode: 'read',
    sidebarVisible: false,
    splitRatio: 0.3
  }

  it('leaves a valid session alone', () => {
    expect(validateSession(session)).toEqual(session)
  })

  it('keeps drafts of damaged tabs and drops only useless ones', () => {
    const repaired = validateSession({
      tabs: [{ id: 'x', path: 'relative.md', draft: 'text', cursor: -4 }, null, { draft: 'no id' }, { id: 'x' }],
      activeId: 'gone',
      viewMode: 'party',
      splitRatio: NaN
    })
    expect(repaired).toEqual({
      tabs: [{ id: 'x', path: null, name: '未命名', draft: 'text', eol: '\n', bom: false, mtimeMs: null, cursor: 0 }],
      activeId: 'x',
      folder: null,
      viewMode: 'split',
      sidebarVisible: true,
      splitRatio: 0.5
    })
    for (const bad of [undefined, null, 5, [], {}, { tabs: 'x' }]) expect(validateSession(bad)).toBeNull()
    expect(validateStoredSession({ session, granted: ['/a.md', 'b', 1] })).toEqual({ session, granted: ['/a.md'] })
  })

  it('keeps recent files unique and most recent first', () => {
    expect(addRecent(['/a', '/b'], '/b')).toEqual(['/b', '/a'])
    expect(addRecent(Array.from({ length: 20 }, (_, i) => `/${i}`), '/new')).toHaveLength(20)
  })
})

describe('window bounds', () => {
  const screen = { x: 0, y: 25, width: 1440, height: 875 }

  it('restores visible bounds and discards those of a missing display', () => {
    const saved = { x: 100, y: 100, width: 900, height: 600 }
    expect(restoreBounds(saved, [screen])).toEqual(saved)
    expect(restoreBounds({ ...saved, x: 3000 }, [screen])).toEqual({ width: 1200, height: 800 })
    expect(restoreBounds({ ...saved, x: 3000 }, [screen, { ...screen, x: 2560 }])).toMatchObject({ x: 3000 })
    expect(restoreBounds({ ...saved, width: 5000 }, [screen])).toMatchObject({ width: 1440 })
    expect(restoreBounds(null, [screen])).toEqual({ width: 1200, height: 800 })
  })

  it('ignores damaged state', () => {
    expect(validateWindowState({ bounds: { x: 1 } })).toEqual({ bounds: null, maximized: false })
    expect(validateWindowState(undefined)).toEqual({ bounds: null, maximized: false })
  })
})

it('starts in the language of the system, but keeps Chinese for settings from before there was a choice', () => {
  const load = (raw: unknown, isOldUser = raw !== undefined): unknown[] => {
    const s = validateSettings(raw, initialSettings(isOldUser, ['ja-JP', 'en-US']))
    return [s.language, s.dictationLanguage]
  }
  expect(load(undefined)).toEqual(['ja', 'ja-JP'])
  expect(load(undefined, true)).toEqual(['zh', 'zh-CN'])
  expect(load({ theme: 'dark' })).toEqual(['zh', 'zh-CN'])
  expect(load({ language: 'ko', dictationLanguage: 'es-MX' })).toEqual(['ko', 'es-MX'])
  expect(load({ language: 'xx' })).toEqual(['zh', 'zh-CN'])
})
