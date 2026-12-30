import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LANGUAGES, t, type Key, type Language } from '@shared/i18n'
import type { Settings, ThemeMode, TreeNode } from '@shared/types'
import { baseName, dirName } from '@shared/paths'
import { isMac, keyLabel } from './keyLabel'
import { COMMANDS } from './commands'
import { fuzzy } from './fuzzy'
import { app } from './instance'
import { useApp } from './store'

export function Overlays() {
  const overlay = useApp((s) => s.overlay)
  if (!overlay) return null
  const close = (): void => app.setOverlay(null)
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); close() } }}>
      {overlay === 'quickOpen' && <QuickOpen />}
      {overlay === 'palette' && <Palette />}
      {overlay === 'settings' && <SettingsDialog />}
      {overlay === 'shortcuts' && <Shortcuts />}
    </div>
  )
}

interface PickItem {
  key: string
  label: string
  detail?: string
  keys?: string
  run: () => void
}

function Picker({ items, placeholder, empty }: { items: PickItem[]; placeholder: string; empty: string }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const deferred = useDeferredValue(query)

  const shown = useMemo(() => {
    if (!deferred.trim()) return items.slice(0, 60).map((item) => ({ item, positions: [] as number[] }))
    return items
      .flatMap((item) => {
        const label = fuzzy(deferred, item.label)
        if (label) return [{ item, positions: label.positions, score: label.score + 50 }]
        const detail = item.detail ? fuzzy(deferred, `${item.detail}/${item.label}`) : null
        return detail ? [{ item, positions: [] as number[], score: detail.score }] : []
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
  }, [items, deferred])

  const sel = Math.min(index, Math.max(0, shown.length - 1))
  useEffect(() => {
    list.current?.children[sel]?.scrollIntoView({ block: 'nearest' })
  }, [sel, shown])

  const pick = (it?: PickItem): void => {
    if (!it) return
    app.setOverlay(null)
    it.run()
  }
  return (
    <div className="picker" role="dialog" aria-label={placeholder}>
      <input autoFocus className="picker-input" value={query} placeholder={placeholder} spellCheck={false} role="combobox"
        aria-expanded aria-controls="picker-list" aria-activedescendant={shown.length ? `pick-${sel}` : undefined}
        onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (shown.length) setIndex((sel + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
          }
          if (e.key === 'Enter') { e.preventDefault(); pick(shown[sel]?.item) }
        }} />
      <div className="picker-list" id="picker-list" role="listbox" ref={list}>
        {shown.map(({ item, positions }, i) => (
          <div key={item.key} id={`pick-${i}`} role="option" aria-selected={i === sel} className="picker-item"
            onMouseMove={() => { if (i !== sel) setIndex(i) }} onClick={() => pick(item)}>
            <span className="picker-label"><Marked text={item.label} positions={positions} /></span>
            {item.detail && <span className="picker-detail ellipsis">{item.detail}</span>}
            {item.keys && <kbd>{item.keys}</kbd>}
          </div>
        ))}
        {!shown.length && <p className="side-empty">{query ? t('picker.none') : empty}</p>}
      </div>
    </div>
  )
}

function Marked({ text, positions }: { text: string; positions: number[] }) {
  if (!positions.length) return text
  const set = new Set(positions)
  return [...text].map((c, i) => (set.has(i) ? <b key={i}>{c}</b> : c))
}

function flatten(node: TreeNode, out: string[] = []): string[] {
  for (const c of node.children ?? []) {
    if (c.children) flatten(c, out)
    else out.push(c.path)
  }
  return out
}

function QuickOpen() {
  const docs = useApp((s) => s.docs)
  const activeId = useApp((s) => s.activeId)
  const recent = useApp((s) => s.recent)
  const tree = useApp((s) => s.tree)
  const folder = useApp((s) => s.folder)
  const items = useMemo(() => {
    const seen = new Set<string>()
    const out: PickItem[] = []
    for (const d of docs) {
      if (d.path) seen.add(d.path)
      if (d.id !== activeId) out.push({ key: d.id, label: d.name, detail: t('picker.open'), run: () => void app.activate(d.id) })
    }
    for (const p of [...recent, ...(tree ? flatten(tree) : [])]) {
      if (seen.has(p)) continue
      seen.add(p)
      const dir = dirName(p)
      const detail = folder && dir.startsWith(folder) ? dir.slice(folder.length + 1) || baseName(folder) : dir
      out.push({ key: p, label: baseName(p), detail, run: () => void app.openPath(p) })
    }
    return out
  }, [docs, activeId, recent, tree, folder])
  return <Picker items={items} placeholder={t('picker.fileName')} empty={t('picker.noFiles')} />
}

function Palette() {
  const items = useMemo<PickItem[]>(() => COMMANDS
    .filter((c) => c.id !== 'nav.commandPalette')
    .map((c) => ({ key: c.id, label: c.label, detail: t(`group.${c.group}`), keys: c.keys && keyLabel(c.keys), run: () => app.run(c.id) })), [])
  return <Picker items={items} placeholder={t('picker.command')} empty="" />
}

function Dialog({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <div className="dialog" role="dialog" aria-modal aria-label={title} tabIndex={-1} ref={ref}>
      <header><h2>{title}</h2><button className="btn" onClick={() => app.setOverlay(null)}>{t('common.done')}</button></header>
      <div className="dialog-body">{children}</div>
    </div>
  )
}

const THEMES: ThemeMode[] = ['system', 'light', 'dark']
/** Of the speech recogniser, each under its own name. */
const SPEECH: [string, string][] = [
  ['zh-CN', '普通话'], ['zh-HK', '粤语（香港）'], ['zh-TW', '国语（台湾）'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['ja-JP', '日本語'],
  ['ko-KR', '한국어'], ['es-ES', 'Español (España)'], ['es-MX', 'Español (México)']
]
const WIDTHS: [number, Key][] = [[680, 'settings.width.narrow'], [820, 'settings.width.medium'], [1000, 'settings.width.wide'], [0, 'settings.width.full']]

function SettingsDialog() {
  const s = useApp((st) => st.settings)
  const set = (patch: Partial<Settings>): void => void app.updateSettings(patch)
  const check = (key: 'lineNumbers' | 'spellcheck' | 'syncScroll' | 'autoSave' | 'typewriter' | 'dictationCleanup', label: string, hint?: string): ReactNode => (
    <label className="setting">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} />
    </label>
  )
  const size = (key: 'editorFontSize' | 'previewFontSize', label: string): ReactNode => (
    <label className="setting">
      <span>{label}</span>
      <span className="range"><input type="range" min={11} max={28} value={s[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /><output>{s[key]} px</output></span>
    </label>
  )
  return (
    <Dialog title={t('settings.title')}>
      <label className="setting">
        <span>{t('settings.language')}</span>
        <select className="input" value={s.language} onChange={(e) => set({ language: e.target.value as Language })}>
          {LANGUAGES.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      </label>
      <Choice label={t('settings.theme')} options={THEMES.map((v) => [v, t(`settings.theme.${v}`)])} value={s.theme} onChange={(theme) => set({ theme })} />
      <Choice label={t('settings.width')} options={WIDTHS.map(([v, key]) => [v, t(key)])} value={s.contentWidth} onChange={(contentWidth) => set({ contentWidth })} />
      {size('editorFontSize', t('settings.editorFont'))}
      {size('previewFontSize', t('settings.previewFont'))}
      {check('autoSave', t('settings.autoSave'), t('settings.autoSaveHint'))}
      {check('syncScroll', t('settings.sync'))}
      {check('typewriter', t('cmd.view.typewriter'), t('settings.typewriterHint'))}
      {check('lineNumbers', t('settings.lineNumbers'))}
      {check('spellcheck', t('settings.spellcheck'))}
      <ImageFolder value={s.imageFolder} onChange={(imageFolder) => set({ imageFolder })} />
      {isMac && <label className="setting">
        <span>{t('settings.dictation')}<small>{t('settings.dictationHint')}</small></span>
        <select className="input" value={s.dictationLanguage} onChange={(e) => set({ dictationLanguage: e.target.value })}>
          {SPEECH.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      </label>}
      {isMac && check('dictationCleanup', t('settings.cleanup'), t('settings.cleanupHint'))}
    </Dialog>
  )
}

function Choice<T extends string | number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="setting">
      <span>{label}</span>
      <div className="segmented text" role="group" aria-label={label}>
        {options.map(([v, text]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
      </div>
    </div>
  )
}

function ImageFolder({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  const commit = (): void => {
    // Stay next to the document: no absolute or parent paths.
    const clean = text.trim().split(isMac ? '/' : /[\\/]/).filter((p) => p && p !== '.' && p !== '..').join('/')
    setText(clean)
    if (clean !== value) onChange(clean)
  }
  return (
    <label className="setting">
      <span>{t('settings.imageFolder')}<small>{t('settings.imageFolderHint')}</small></span>
      <input className="input" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit() }} />
    </label>
  )
}

function Shortcuts() {
  const groups = Map.groupBy(COMMANDS.filter((c) => c.keys), (c) => c.group)
  return (
    <Dialog title={t('cmd.app.shortcuts')}>
      <div className="shortcuts">
        {[...groups].map(([name, list]) => (
          <section key={name}>
            <h3>{t(`group.${name}`)}</h3>
            {list.map((c) => <div key={c.id}><span>{c.label}</span><kbd>{keyLabel(c.keys!)}</kbd></div>)}
            {isMac && name === 'edit' && <div><span>{t('shortcuts.hold')}</span><kbd>{t('shortcuts.rightOption')}</kbd></div>}
          </section>
        ))}
      </div>
    </Dialog>
  )
}
