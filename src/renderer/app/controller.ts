import { t } from '@shared/i18n'
import type { Api, AppCommand, DictationEvent, EditorCommand, FileData, SearchHit, SessionTab, Settings, TreeNode, ViewMode } from '@shared/types'
import type { CursorInfo, EditorHandle } from '../editor/types'
import type { CountWords, ExportDocument, ExtractOutline, PreviewHandle, RichText, ToggleTask } from '../preview/types'
import { baseName, dirName, isInside } from '@shared/paths'
import type { DiagramSession } from '../diagram/DiagramEditor'
import { fromMermaid, insertFence, mermaidFences, replaceFence, UnsupportedDiagram } from '../diagram/mermaidText'
import { emptyDiagram } from '../diagram/model'
import { isMac, revealLabel, trashLabel } from './keyLabel'
import { applyLanguage } from './language'
import { polish } from './polish'
import type { DictationState, Doc, Overlay, SidebarTab, Store, Toast } from './store'

export interface MarkdownTools {
  extractOutline: ExtractOutline
  toggleTask: ToggleTask
  countWords: CountWords
  exportDocument: ExportDocument
  copyableHtml: RichText
}

const AUTO_SAVE_DELAY = 1200
const SESSION_DELAY = 800
const FONT_RANGE = { min: 11, max: 28 }

export const isMarkdown = (path: string): boolean => /\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(path)

/** All document and window behaviour. UI components only read the store and call methods here. */
export class Controller {
  private editor!: EditorHandle
  private preview!: PreviewHandle
  private topLines = new Map<string, number>()
  private opening = new Map<string, Promise<string | null>>()
  private saving = new Map<string, Promise<unknown>>()
  private autoSaveTimers = new Map<string, number>()
  private sessionTimer = 0
  private renderTimer = 0
  private renderCost = 0
  private searchSeq = 0
  private nextToast = 1
  private systemDark = false
  private diagramSession: DiagramSession | null = null

  constructor(
    private api: Api,
    private store: Store,
    private tools: MarkdownTools
  ) {}

  // ---------------------------------------------------------------- startup

  async start(editor: EditorHandle, preview: PreviewHandle): Promise<void> {
    this.editor = editor
    this.preview = preview
    const { api } = this

    api.onCommand((c) => this.run(c))
    api.onOpenPath((e) => void (e.isDirectory ? this.openFolder(e.path) : this.openPath(e.path)))
    api.onFileChanged((e) => void this.onDiskEvent(e.path, e.kind))
    api.onTreeChanged((tree) => this.store.set({ tree }))
    api.onDictation(this.onDictation)
    api.onBeforeClose(() => void this.keepDrawing().then(() => this.flushSession()).finally(() => api.closeReady()))

    try {
      this.applySettings(await api.getSettings())
      await this.restoreSession()
      this.store.set({ recent: await api.getRecentFiles() })
    } catch (e) {
      this.toast(t('error.restore', { error: String(e) }), 'error')
    } finally {
      this.store.set({ ready: true })
      api.rendererReady()
    }
  }

  private async restoreSession(): Promise<void> {
    const s = await this.api.loadSession()
    if (!s) return
    this.store.set({ viewMode: s.viewMode, sidebarVisible: s.sidebarVisible, splitRatio: s.splitRatio })
    if (s.folder) await this.openFolder(s.folder, true)

    const docs = (await Promise.all(s.tabs.map((t) => this.restoreTab(t)))).filter((d) => d !== null)
    this.store.set({ docs })
    this.watch()
    const active = docs.find((d) => d.id === s.activeId) ?? docs[0]
    await this.activate(active?.id ?? null)
  }

  private async restoreTab(t: SessionTab): Promise<Doc | null> {
    const base = { id: t.id, path: t.path, name: t.name, eol: t.eol, bom: t.bom }
    if (!t.path) {
      this.editor.openDoc(t.id, t.draft ?? '', t.cursor)
      return { ...base, mtimeMs: null, saved: '', dirty: !!t.draft, disk: 'ok' }
    }
    const r = await this.api.readFile(t.path)
    if (!r.ok) {
      if (t.draft === null) return null
      this.editor.openDoc(t.id, t.draft, t.cursor)
      return { ...base, mtimeMs: t.mtimeMs, saved: '', dirty: true, disk: 'deleted' }
    }
    const f = r.value
    this.editor.openDoc(t.id, t.draft ?? f.content, t.cursor)
    const dirty = t.draft !== null && t.draft !== f.content
    return {
      ...base, eol: f.eol, bom: f.bom, mtimeMs: f.mtimeMs, saved: f.content, dirty,
      disk: dirty && t.mtimeMs !== f.mtimeMs ? 'changed' : 'ok'
    }
  }

  // ---------------------------------------------------------------- session

  private scheduleSession(): void {
    if (!this.store.get().ready) return
    clearTimeout(this.sessionTimer)
    this.sessionTimer = window.setTimeout(() => void this.flushSession(), SESSION_DELAY)
  }

  private async flushSession(): Promise<void> {
    clearTimeout(this.sessionTimer)
    const s = this.store.get()
    // Before the restore has finished the store is incomplete; writing it would drop tabs.
    if (!s.ready) return
    await this.api.saveSession({
      tabs: s.docs.map((d) => ({
        id: d.id, path: d.path, name: d.name, eol: d.eol, bom: d.bom, mtimeMs: d.mtimeMs,
        draft: d.dirty ? this.editor.getContent(d.id) : null,
        cursor: this.editor.getCursor(d.id)
      })),
      activeId: s.activeId, folder: s.folder, viewMode: s.viewMode,
      sidebarVisible: s.sidebarVisible, splitRatio: s.splitRatio
    })
  }

  // ---------------------------------------------------------------- documents

  private doc(id: string | null): Doc | undefined {
    return this.store.get().docs.find((d) => d.id === id)
  }
  get activeDoc(): Doc | undefined {
    return this.doc(this.store.get().activeId)
  }

  private patchDoc(id: string, patch: Partial<Doc>): void {
    const docs = this.store.get().docs.map((d) => (d.id === id ? { ...d, ...patch } : d))
    this.store.set({ docs })
    this.updateTitle()
    this.scheduleSession()
  }

  private updateTitle(): void {
    const d = this.activeDoc
    this.api.setTitle({ title: d?.name ?? t('app.name'), path: d?.path ?? null, dirty: d?.dirty ?? false })
  }

  private watch(): void {
    void this.api.watchFiles(this.store.get().docs.flatMap((d) => (d.path ? [d.path] : [])))
  }

  newDoc(content = ''): string {
    const taken = new Set(this.store.get().docs.map((d) => d.name))
    const untitled = t('file.untitled')
    let name = `${untitled}.md`
    for (let n = 2; taken.has(name); n++) name = `${untitled} ${n}.md`
    const doc: Doc = {
      id: crypto.randomUUID(), path: null, name, eol: '\n', bom: false,
      mtimeMs: null, saved: '', dirty: content !== '', disk: 'ok'
    }
    this.editor.openDoc(doc.id, content)
    this.store.set({ docs: [...this.store.get().docs, doc] })
    if (this.store.get().viewMode === 'read') this.setViewMode('split')
    void this.activate(doc.id).then(() => this.editor.focus())
    return doc.id
  }

  /** Opens or focuses a file. Returns the doc id, or null if it could not be read. */
  openPath(path: string): Promise<string | null> {
    const pending = this.opening.get(path)
    if (pending) return pending
    const p = this.doOpen(path).finally(() => this.opening.delete(path))
    this.opening.set(path, p)
    return p
  }

  private async doOpen(path: string): Promise<string | null> {
    const open = this.store.get().docs.find((d) => d.path === path)
    if (open) {
      await this.activate(open.id)
      return open.id
    }
    const r = await this.api.readFile(path)
    if (!r.ok) {
      this.toast(t('error.open', { name: baseName(path), reason: t(`read.${r.error}`) }), 'error')
      return null
    }
    const f = r.value
    const doc: Doc = {
      id: crypto.randomUUID(), path: f.path, name: f.name, eol: f.eol, bom: f.bom,
      mtimeMs: f.mtimeMs, saved: f.content, dirty: false, disk: 'ok'
    }
    this.editor.openDoc(doc.id, f.content)
    // An untouched blank tab is just a placeholder: take its place.
    const s = this.store.get()
    const blank = s.docs.find((d) => d.id === s.activeId && !d.path && !d.dirty)
    this.store.set({ docs: blank ? s.docs.map((d) => (d === blank ? doc : d)) : [...s.docs, doc] })
    await this.activate(doc.id)
    if (blank) this.forget(blank.id)
    this.watch()
    void this.api.getRecentFiles().then((recent) => this.store.set({ recent }))
    return doc.id
  }

  async activate(id: string | null): Promise<void> {
    const prev = this.store.get().activeId
    if (prev && prev !== id && this.doc(prev)) this.topLines.set(prev, this.readTopLine())
    this.store.set({ activeId: id, cursor: null, previewFind: false })
    this.editor.switchTo(id)
    this.updateTitle()
    this.scheduleSession()
    await this.showAt(id ? (this.topLines.get(id) ?? 0) : 0)
  }

  /** Renders the active doc and puts whichever panes are visible at the given line. */
  private async showAt(line: number): Promise<void> {
    const { activeId } = this.store.get()
    if (activeId) this.topLines.set(activeId, line)
    // The text is in place synchronously; only diagrams arrive later, and the preview keeps its position then.
    const rendered = this.renderNow()
    const s = this.store.get()
    if (activeId && s.viewMode !== 'read') this.editor.scrollToLine(line)
    if (activeId && s.viewMode !== 'edit') this.preview.scrollToLine(line)
    this.store.set({ topLine: line })
    await rendered
  }

  private readTopLine(): number {
    return this.store.get().viewMode === 'read' ? this.preview.getTopLine() : this.editor.getTopLine()
  }

  private forget(id: string): void {
    clearTimeout(this.autoSaveTimers.get(id))
    this.autoSaveTimers.delete(id)
    this.topLines.delete(id)
    this.editor.closeDoc(id)
  }

  async closeTab(id: string): Promise<boolean> {
    const doc = this.doc(id)
    if (!doc) return true
    if (doc.dirty) {
      await this.activate(id)
      const choice = await this.api.confirm({
        message: t('save.ask', { name: doc.name }),
        detail: t('save.askDetail'),
        buttons: [t('cmd.file.save'), t('save.discard'), t('common.cancel')],
        cancelId: 2
      })
      if (choice === 2) return false
      if (choice === 0) {
        if (!(await this.save(id))) return false
        // Typed on while the save was running: ask again rather than drop it.
        if (this.doc(id)?.dirty) return this.closeTab(id)
      }
    }
    await this.removeDoc(id)
    return true
  }

  private async removeDoc(id: string): Promise<void> {
    const { docs, activeId } = this.store.get()
    const i = docs.findIndex((d) => d.id === id)
    if (i < 0) return
    const rest = docs.filter((d) => d.id !== id)
    this.store.set({ docs: rest })
    if (activeId === id) await this.activate((rest[i] ?? rest[i - 1])?.id ?? null)
    this.forget(id)
    this.watch()
    this.scheduleSession()
  }

  async closeOthers(id: string): Promise<void> {
    for (const d of this.store.get().docs) if (d.id !== id && !(await this.closeTab(d.id))) return
  }

  moveTab(id: string, toIndex: number): void {
    const docs = [...this.store.get().docs]
    const from = docs.findIndex((d) => d.id === id)
    if (from < 0 || from === toIndex) return
    const [d] = docs.splice(from, 1)
    docs.splice(toIndex, 0, d)
    this.store.set({ docs })
    this.scheduleSession()
  }

  private stepTab(delta: number): void {
    const { docs, activeId } = this.store.get()
    if (docs.length < 2) return
    const i = docs.findIndex((d) => d.id === activeId)
    void this.activate(docs[(i + delta + docs.length) % docs.length].id)
  }

  // ---------------------------------------------------------------- saving

  /** Returns false when the user cancelled or the write failed. Saves of one doc never overlap. */
  save(id: string, background = false): Promise<boolean> {
    const before = this.saving.get(id) ?? Promise.resolve()
    const p = before.then(() => this.doSave(id, background))
    const tail = p.catch(() => undefined).finally(() => {
      if (this.saving.get(id) === tail) this.saving.delete(id)
    })
    this.saving.set(id, tail)
    return p
  }

  private async doSave(id: string, background: boolean): Promise<boolean> {
    const doc = this.doc(id)
    if (!doc) return false
    if (!doc.path) return background ? false : this.doSaveAs(id)
    if (background && (!doc.dirty || doc.disk !== 'ok')) return false
    const content = this.editor.getContent(id)
    const write = (expectedMtimeMs: number | null) =>
      this.api.writeFile({ path: doc.path!, content, eol: doc.eol, bom: doc.bom, expectedMtimeMs })
    let r = await write(doc.disk === 'deleted' ? null : doc.mtimeMs)
    if (!r.ok && r.error === 'conflict') {
      // Touched, or rewritten with the same text: nothing of anyone's would be lost.
      const disk = await this.api.readFile(doc.path)
      if (disk.ok && disk.value.content === doc.saved) r = await write(disk.value.mtimeMs)
    }
    if (r.ok) {
      this.markSaved(id, content, r.value.mtimeMs)
      return true
    }
    if (r.error !== 'conflict') {
      this.toast(t('error.save', { reason: r.message }), 'error')
      return false
    }
    if (background) {
      await this.onDiskEvent(doc.path, 'changed')
      return false
    }
    const choice = await this.api.confirm({
      message: t('conflict.message', { name: doc.name }),
      detail: t('conflict.detail'),
      buttons: [t('conflict.overwrite'), t('conflict.reload'), t('common.cancel')],
      cancelId: 2,
      danger: true
    })
    if (choice === 1) await this.reloadFromDisk(id)
    if (choice !== 0) return false
    const latest = this.editor.getContent(id)
    const forced = await this.api.writeFile({ path: doc.path, content: latest, eol: doc.eol, bom: doc.bom, expectedMtimeMs: null })
    if (!forced.ok) {
      this.toast(t('error.save', { reason: forced.message }), 'error')
      return false
    }
    this.markSaved(id, latest, forced.value.mtimeMs)
    return true
  }

  private markSaved(id: string, content: string, mtimeMs: number): void {
    if (!this.doc(id)) return
    this.patchDoc(id, { saved: content, mtimeMs, disk: 'ok', dirty: this.editor.getContent(id) !== content })
  }

  private async doSaveAs(id: string): Promise<boolean> {
    const doc = this.doc(id)
    if (!doc) return false
    const dir = doc.path ? dirName(doc.path) : this.store.get().folder
    const path = await this.api.saveFileDialog(doc.path ? doc.name : this.suggestName(id), dir)
    if (!path) return false
    if (this.store.get().docs.some((d) => d.id !== id && d.path === path)) {
      this.toast(t('error.openElsewhere'), 'error')
      return false
    }
    const content = this.editor.getContent(id)
    // The dialog has already asked about replacing an existing file.
    const r = await this.api.writeFile({ path, content, eol: doc.eol, bom: doc.bom, expectedMtimeMs: null })
    if (!r.ok) {
      this.toast(t('error.save', { reason: r.message }), 'error')
      return false
    }
    this.patchDoc(id, { path, name: baseName(path) })
    this.markSaved(id, content, r.value.mtimeMs)
    this.watch()
    // Relative images now resolve against the new location.
    if (id === this.store.get().activeId) this.scheduleRender()
    return true
  }

  /** Uses the first heading as the file name of an untitled document. */
  private suggestName(id: string): string {
    const heading = this.tools.extractOutline(this.editor.getContent(id))[0]?.text
    const clean = heading?.replace(/[/\\:*?"<>|\n]/g, ' ').replace(/^\.+/, '').trim().slice(0, 60)
    return clean ? `${clean}.md` : (this.doc(id)?.name ?? `${t('file.untitled')}.md`)
  }

  private scheduleAutoSave(id: string): void {
    clearTimeout(this.autoSaveTimers.get(id))
    if (!this.store.get().settings.autoSave) return
    this.autoSaveTimers.set(id, window.setTimeout(() => void this.save(id, true), AUTO_SAVE_DELAY))
  }

  // ---------------------------------------------------------------- disk changes

  private async onDiskEvent(path: string, kind: 'changed' | 'deleted'): Promise<void> {
    const id = this.store.get().docs.find((d) => d.path === path)?.id
    if (!id) return
    if (kind === 'deleted') {
      this.patchDoc(id, { disk: 'deleted', dirty: true })
      return
    }
    const r = await this.api.readFile(path)
    const doc = this.doc(id)
    if (!doc || doc.path !== path) return
    if (!r.ok) {
      if (r.error === 'not-found') this.patchDoc(id, { disk: 'deleted', dirty: true })
      return
    }
    // An older read finishing after one of our own saves.
    if (doc.mtimeMs !== null && r.value.mtimeMs < doc.mtimeMs && doc.disk === 'ok') return
    const mine = this.editor.getContent(id)
    if (mine === r.value.content || mine === doc.saved) this.adopt(id, r.value)
    else if (r.value.content === doc.saved) this.patchDoc(id, { mtimeMs: r.value.mtimeMs, disk: 'ok' })
    else this.patchDoc(id, { disk: 'changed' })
  }

  /** Makes the editor and the bookkeeping match a freshly read file. */
  private adopt(id: string, f: FileData): void {
    this.editor.replaceContent(id, f.content, { silent: true })
    this.patchDoc(id, { saved: f.content, mtimeMs: f.mtimeMs, eol: f.eol, bom: f.bom, dirty: false, disk: 'ok' })
    if (id === this.store.get().activeId) this.scheduleRender()
  }

  async reloadFromDisk(id: string): Promise<void> {
    const path = this.doc(id)?.path
    if (!path) return
    const r = await this.api.readFile(path)
    if (r.ok) this.adopt(id, r.value)
    else this.toast(t('error.reload', { reason: t(`read.${r.error}`) }), 'error')
  }

  /** Dismisses the "changed on disk" banner; the next save overwrites the version seen now. */
  async keepMine(id: string): Promise<void> {
    const path = this.doc(id)?.path
    if (!path) return
    const r = await this.api.readFile(path)
    if (r.ok) this.patchDoc(id, { saved: r.value.content, mtimeMs: r.value.mtimeMs, disk: 'ok', dirty: true })
  }

  // ---------------------------------------------------------------- folder

  async openFolder(path: string | null, quiet = false): Promise<void> {
    const r = await this.api.openFolder(path)
    if (!r.ok) {
      if (!quiet) this.toast(t('error.openFolder'), 'error')
      return
    }
    this.store.set({
      folder: path, tree: path ? r.value : null, search: { query: '', hits: [], busy: false },
      ...(quiet || !path ? {} : { sidebarVisible: true, sidebarTab: 'files' as const })
    })
    this.scheduleSession()
  }

  async searchFolder(query: string): Promise<void> {
    const seq = ++this.searchSeq
    if (!query.trim()) {
      this.store.set({ search: { query, hits: [], busy: false } })
      return
    }
    this.store.set({ search: { ...this.store.get().search, query, busy: true } })
    const hits = await this.api.searchFolder(query)
    if (seq === this.searchSeq) this.store.set({ search: { query, hits, busy: false } })
  }

  async createFile(dir: string, name: string): Promise<void> {
    const file = isMarkdown(name) ? name : `${name}.md`
    const r = await this.api.createFile(dir, file)
    if (r.ok) await this.openPath(r.value)
    else this.toast(t('error.create', { reason: t(`change.${r.error}`) }), 'error')
  }

  async rename(path: string, newName: string): Promise<void> {
    if (newName === baseName(path)) return
    const r = await this.api.rename(path, newName)
    if (!r.ok) {
      this.toast(t('error.rename', { reason: t(`change.${r.error}`) }), 'error')
      return
    }
    for (const d of this.store.get().docs) {
      if (!d.path || !isInside(d.path, path)) continue
      const moved = r.value + d.path.slice(path.length)
      const dirty = this.editor.getContent(d.id) !== d.saved
      // The watcher may have reported the old path as deleted before we got here.
      this.patchDoc(d.id, { path: moved, name: baseName(moved), disk: d.disk === 'deleted' ? 'ok' : d.disk, dirty })
    }
    this.watch()
  }

  async trash(node: TreeNode): Promise<void> {
    const choice = await this.api.confirm({
      message: t(isMac ? 'trash.ask.mac' : 'trash.ask.windows', { name: node.name }),
      buttons: [trashLabel(), t('common.cancel')],
      cancelId: 1,
      danger: true
    })
    if (choice !== 0) return
    const r = await this.api.trash(node.path)
    if (!r.ok) {
      this.toast(t('error.trash', { reason: t(`change.${r.error}`) }), 'error')
      return
    }
    for (const d of this.store.get().docs) {
      if (!d.path || !isInside(d.path, node.path)) continue
      if (this.editor.getContent(d.id) === d.saved) await this.removeDoc(d.id)
      else this.patchDoc(d.id, { disk: 'deleted', dirty: true })
    }
  }

  // ---------------------------------------------------------------- editor and preview events

  onChange = (id: string, content: string): void => {
    const doc = this.doc(id)
    if (!doc) return
    const dirty = doc.disk === 'deleted' || content !== doc.saved
    if (dirty !== doc.dirty) this.patchDoc(id, { dirty })
    this.scheduleSession()
    if (dirty && doc.path) this.scheduleAutoSave(id)
    if (id === this.store.get().activeId) this.scheduleRender()
  }

  onCursor = (cursor: CursorInfo): void => this.store.set({ cursor })

  onEditorScroll = (line: number): void => {
    const s = this.store.get()
    if (s.viewMode === 'read') return
    if (s.viewMode === 'split' && s.settings.syncScroll) this.preview.scrollToLine(line)
    this.store.set({ topLine: line })
  }

  onPreviewScroll = (line: number): void => {
    const s = this.store.get()
    if (s.viewMode === 'edit') return
    if (s.viewMode === 'split' && s.settings.syncScroll) this.editor.scrollToLine(line)
    this.store.set({ topLine: line })
  }

  onToggleTask = (line: number, checked: boolean): void => {
    const id = this.store.get().activeId
    if (!id) return
    this.editor.replaceContent(id, this.tools.toggleTask(this.editor.getContent(id), line, checked))
    void this.renderNow()
  }

  onEditAt = (line: number): void => {
    if (this.store.get().viewMode === 'read') this.setViewMode('split')
    this.editor.revealLine(line)
  }

  onImage = async (file: File): Promise<string | null> => {
    const id = this.store.get().activeId
    if (!id) return null
    if (!this.doc(id)?.path) {
      this.toast(t('image.saveFirst'), 'info')
      if (!(await this.save(id))) return null
    }
    const docPath = this.doc(id)?.path
    if (!docPath) return null
    // Clipboard images are all called image.png; a timestamp tells them apart.
    const stamp = new Date().toLocaleString('sv').replace(/\D/g, '')
    const suggestedName = /^image\.\w+$/i.test(file.name) ? file.name.replace('.', `-${stamp}.`) : file.name
    const r = await this.api.saveImage({
      docPath, folder: this.store.get().settings.imageFolder, suggestedName, data: await file.arrayBuffer()
    })
    if (r.ok) return r.value
    this.toast(t('error.image', { reason: r.message }), 'error')
    return null
  }

  onOpenLink = async (href: string): Promise<void> => {
    if (href.startsWith('#')) {
      this.preview.scrollToSlug(safeDecode(href.slice(1)))
      return
    }
    if (/^(https?|mailto):/i.test(href)) {
      await this.api.openExternal(href)
      return
    }
    const docPath = this.activeDoc?.path
    if (!docPath) {
      this.toast(t('link.saveFirst'), 'info')
      return
    }
    const target = await this.api.resolveLink(docPath, href)
    if (!target) return
    const id = await this.openPath(target.path)
    const slug = safeDecode(target.hash.replace(/^#/, ''))
    if (id && slug) this.goToSlug(slug)
  }

  private goToSlug(slug: string): void {
    const item = this.store.get().outline.find((o) => o.slug === slug)
    if (item) this.goToLine(item.line)
  }

  /** Jumps in whichever panes are visible. */
  goToLine(line: number, range?: { start: number; end: number }): void {
    const { viewMode } = this.store.get()
    if (viewMode !== 'read') this.editor.revealLine(line, range)
    if (viewMode !== 'edit') this.preview.scrollToLine(line)
    this.store.set({ topLine: line })
  }

  async openHit(hit: SearchHit): Promise<void> {
    const id = await this.openPath(hit.path)
    if (!id) return
    // Long lines are shortened in search results, so locate the excerpt in the real line first.
    const line = this.editor.getContent(id).split('\n')[hit.line] ?? ''
    const shift = line.indexOf(hit.text)
    this.goToLine(hit.line, shift < 0 ? undefined : { start: shift + hit.start, end: shift + hit.end })
  }

  private scheduleRender(): void {
    clearTimeout(this.renderTimer)
    // Slow documents get a longer pause so typing never waits for the preview.
    const delay = Math.min(500, 50 + this.renderCost * 2)
    this.renderTimer = window.setTimeout(() => void this.renderNow(), delay)
  }

  private async renderNow(): Promise<void> {
    clearTimeout(this.renderTimer)
    const doc = this.activeDoc
    const source = doc ? this.editor.getContent(doc.id) : ''
    const t = performance.now()
    const rendered = this.store.get().viewMode === 'edit' ? null : this.preview.render(source, doc?.path ?? null)
    this.store.set({ outline: this.tools.extractOutline(source), counts: this.tools.countWords(source) })
    this.renderCost = performance.now() - t
    await rendered
  }

  // ---------------------------------------------------------------- view

  setViewMode(mode: ViewMode): void {
    const s = this.store.get()
    if (mode === s.viewMode) return
    const line = s.activeId ? this.readTopLine() : 0
    this.store.set({ viewMode: mode, previewFind: false })
    // Pane visibility is driven by this attribute so layout is correct before measuring below.
    document.documentElement.dataset.view = mode
    if (mode !== 'read') this.editor.refresh()
    void this.showAt(line)
    if (mode !== 'read') this.editor.focus()
    this.scheduleSession()
  }

  setSplitRatio(splitRatio: number): void {
    this.store.set({ splitRatio: Math.min(0.8, Math.max(0.2, splitRatio)) })
    this.editor.refresh()
    this.scheduleSession()
  }

  refreshLayout(): void {
    this.editor?.refresh()
  }

  showSidebar(tab: SidebarTab): void {
    this.store.set({ sidebarVisible: true, sidebarTab: tab, focusMode: false })
    this.scheduleSession()
  }

  setOverlay(overlay: Overlay | null): void {
    this.store.set({ overlay })
    if (!overlay && this.store.get().viewMode !== 'read') this.editor.focus()
  }

  setStatsOpen(statsOpen: boolean): void {
    this.store.set({ statsOpen })
  }

  setPreviewFind(previewFind: boolean): void {
    this.store.set({ previewFind })
  }

  setSystemDark(dark: boolean): void {
    this.systemDark = dark
    this.applyTheme()
  }

  private applyTheme(): void {
    const { theme } = this.store.get().settings
    const dark = theme === 'system' ? this.systemDark : theme === 'dark'
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    this.store.set({ dark })
    this.editor?.setDark(dark)
    this.preview?.setDark(dark)
  }

  private applySettings(settings: Settings): void {
    const translated = settings.language !== this.store.get().settings.language
    // First: everything that follows shows text.
    applyLanguage(settings.language)
    this.store.set({ settings })
    this.editor.updateSettings(settings)
    this.preview.updateSettings(settings)
    this.applyTheme()
    this.updateTitle()
    // The preview was built again; a new outline tells the find bar.
    if (translated && this.activeDoc) void this.renderNow()
  }

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    this.applySettings({ ...this.store.get().settings, ...patch })
    await this.api.setSettings(patch)
  }

  private zoom(delta: number | null): void {
    const s = this.store.get().settings
    const step = (n: number): number => Math.min(FONT_RANGE.max, Math.max(FONT_RANGE.min, n + (delta ?? 0)))
    void this.updateSettings(
      delta === null
        ? { editorFontSize: 15, previewFontSize: 16 }
        : { editorFontSize: step(s.editorFontSize), previewFontSize: step(s.previewFontSize) }
    )
  }

  toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']): void {
    const id = this.nextToast++
    this.store.set({ toasts: [...this.store.get().toasts.slice(-2), { id, text, kind, action }] })
    window.setTimeout(() => this.dismissToast(id), kind === 'error' || action ? 7000 : 3500)
  }

  dismissToast(id: number): void {
    this.store.set({ toasts: this.store.get().toasts.filter((t) => t.id !== id) })
  }

  // ---------------------------------------------------------------- diagrams

  /** Opens the drawing tool for the Mermaid block at the cursor, or for a new one. */
  private drawAtCursor(): void {
    const docId = this.store.get().activeId ?? this.newDoc()
    const source = this.editor.getContent(docId)
    const line = source.slice(0, this.editor.getCursor(docId)).split('\n').length - 1
    // In reading mode the cursor is out of sight, so do not act on what it happens to be in.
    const inside = this.store.get().viewMode !== 'read' && mermaidFences(source).some((f) => f.start <= line && line <= f.end)
    if (inside) this.onEditDiagram(line)
    else this.store.set({ diagram: { docId, initial: emptyDiagram(), original: null } })
  }

  onEditDiagram = (line: number): void => {
    const docId = this.store.get().activeId
    const fence = docId && mermaidFences(this.editor.getContent(docId)).find((f) => f.start <= line && line <= f.end)
    if (!fence) return
    try {
      const initial = fence.body.trim() ? fromMermaid(fence.body) : emptyDiagram()
      this.store.set({ diagram: { docId, initial, original: { body: fence.body, line: fence.start } } })
    } catch (e) {
      if (!(e instanceof UnsupportedDiagram)) throw e
      this.toast(t('dg.codeOnly', { reason: e.message }))
      this.onEditAt(fence.start + 1)
    }
  }

  setDiagramSession = (session: DiagramSession | null): void => {
    this.diagramSession = session
  }

  finishDiagram = async (mermaid: string): Promise<void> => {
    const d = this.store.get().diagram
    if (!d) return
    this.store.set({ diagram: null })
    const source = this.editor.getContent(d.docId)
    // The document may have been reloaded from disk meanwhile; look for the same block again.
    const fence = d.original && mermaidFences(source)
      .filter((f) => f.body === d.original!.body)
      .sort((a, b) => Math.abs(a.start - d.original!.line) - Math.abs(b.start - d.original!.line))[0]
    const next = fence
      ? { text: replaceFence(source, fence, mermaid), line: fence.start }
      : insertFence(source, this.editor.getCursor(d.docId), mermaid)
    this.editor.replaceContent(d.docId, next.text)
    if (d.docId !== this.store.get().activeId) return
    const rendered = this.renderNow()
    this.goToLine(next.line)
    await rendered
  }

  cancelDiagram = async (changed: boolean): Promise<void> => {
    if (changed) {
      const choice = await this.api.confirm({
        message: t('dg.discardAsk'), buttons: [t('dg.discard'), t('dg.keep')], cancelId: 1, danger: true
      })
      if (choice !== 0) return
    }
    this.store.set({ diagram: null })
    if (this.store.get().viewMode !== 'read') this.editor.focus()
  }

  /** Quitting while drawing puts the drawing into the document, where the session keeps it. */
  private async keepDrawing(): Promise<void> {
    const text = this.diagramSession?.unsaved()
    if (text) await Promise.race([this.finishDiagram(text), new Promise((r) => setTimeout(r, 500))])
  }

  // ---------------------------------------------------------------- dictation

  startDictation(mode: DictationState['mode']): void {
    if (this.store.get().dictation) return
    const docId = this.store.get().activeId ?? this.newDoc()
    if (this.store.get().viewMode === 'read') this.setViewMode('split')
    this.store.set({ dictation: { phase: 'starting', docId, mode, level: 0, text: '', onDevice: false } })
    void this.api.startDictation(this.store.get().settings.dictationLanguage)
  }

  /** Stops listening and inserts what was said. Before the microphone is open there is nothing to insert. */
  finishDictation(): void {
    const d = this.store.get().dictation
    if (d?.phase === 'starting') this.cancelDictation()
    if (d?.phase !== 'listening') return
    this.store.set({ dictation: { ...d, phase: 'finishing', level: 0 } })
    this.api.stopDictation()
  }

  cancelDictation(): void {
    if (!this.store.get().dictation) return
    this.store.set({ dictation: null })
    this.api.cancelDictation()
  }

  /** The key-up of a held key is lost when a permission prompt takes the focus; let the user end it by hand. */
  detachDictation(): void {
    const d = this.store.get().dictation
    if (d) this.store.set({ dictation: { ...d, mode: 'toggle' } })
  }

  private onDictation = (e: DictationEvent): void => {
    const d = this.store.get().dictation
    if (!d) return
    switch (e.type) {
      case 'listening': this.store.set({ dictation: { ...d, phase: 'listening', onDevice: e.onDevice } }); return
      case 'level': if (d.phase === 'listening') this.store.set({ dictation: { ...d, level: e.value } }); return
      case 'partial': this.store.set({ dictation: { ...d, text: e.text } }); return
      case 'final': this.insertDictation(d, e.text); return
      case 'error': {
        // Keep whatever had been recognised before things went wrong.
        this.insertDictation(d, d.text, true)
        const pane = e.error === 'mic-denied' ? 'microphone' : e.error === 'speech-denied' ? 'speech' : null
        this.toast(
          pane ? t(pane === 'microphone' ? 'dictation.needMic' : 'dictation.needSpeech') : t('dictation.interrupted', { reason: e.message }), 'error',
          pane ? { label: t('dictation.openSettings'), run: () => void this.api.openPrivacySettings(pane) } : undefined
        )
      }
    }
  }

  private insertDictation(d: DictationState, raw: string, quiet = false): void {
    this.store.set({ dictation: null })
    const { dictationCleanup, dictationLanguage } = this.store.get().settings
    // The rules know Chinese and English only; elsewhere they would remove real words, such as the Spanish “a”.
    const text = dictationCleanup && /^(zh|en)\b/.test(dictationLanguage) ? polish(raw) : raw.trim()
    if (!text) {
      if (!quiet) this.toast(t('dictation.nothing'))
      return
    }
    if (!this.doc(d.docId)) {
      // The tab was closed meanwhile; do not throw the words away.
      this.newDoc(text)
      return
    }
    this.editor.insertText(d.docId, text)
    if (d.docId === this.store.get().activeId) this.editor.focus()
  }

  // ---------------------------------------------------------------- commands

  private async export(kind: 'html' | 'pdf'): Promise<void> {
    const doc = this.activeDoc
    if (!doc) return
    const title = doc.name.replace(/\.[^.]+$/, '')
    try {
      const html = await this.tools.exportDocument(this.editor.getContent(doc.id), { title, docPath: doc.path })
      const r = kind === 'html' ? await this.api.exportHtml(html, `${title}.html`) : await this.api.exportPdf(html, `${title}.pdf`)
      if (!r.ok) this.toast(t('error.export', { reason: r.message }), 'error')
      else if (r.value) {
        const path = r.value
        this.toast(t('export.done', { name: baseName(path) }), 'info', { label: revealLabel(), run: () => void this.api.revealInFinder(path) })
      }
    } catch (e) {
      this.toast(t('error.export', { reason: String(e) }), 'error')
    }
  }

  /** Copies the selection, or the whole document, so that it pastes with its formatting. */
  private async copyRich(): Promise<void> {
    const doc = this.activeDoc
    if (!doc) return
    const { viewMode, cursor } = this.store.get()
    const selected = viewMode === 'read' ? '' : (cursor?.selectedText ?? '')
    const source = selected.trim() ? selected : this.editor.getContent(doc.id)
    try {
      const html = await this.tools.copyableHtml(source, doc.path)
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([source], { type: 'text/plain' })
      })])
      this.toast(t(selected.trim() ? 'copy.selection' : 'copy.document'))
    } catch (e) {
      this.toast(t('error.copy', { reason: String(e) }), 'error')
    }
  }

  run(cmd: AppCommand): void {
    const s = this.store.get()
    const id = s.activeId
    if (s.diagram && !(isUndo(cmd) && isTextField(document.activeElement))) {
      // The drawing tool covers the document; nothing may change behind it.
      if (cmd === 'edit.undo') this.diagramSession?.undo()
      if (cmd === 'edit.redo') this.diagramSession?.redo()
      return
    }
    switch (cmd) {
      case 'file.new': this.newDoc(); return
      case 'file.open':
        void this.api.openFileDialog().then(async (paths) => { for (const p of paths) await this.openPath(p) })
        return
      case 'file.openFolder':
        void this.api.openFolderDialog().then((p) => { if (p) void this.openFolder(p) })
        return
      case 'file.save': if (id) void this.save(id); return
      case 'file.saveAs': if (id) void this.doSaveAs(id); return
      case 'file.closeTab': if (id) void this.closeTab(id); else window.close(); return
      case 'file.exportHtml': void this.export('html'); return
      case 'file.exportPdf': void this.export('pdf'); return
      case 'file.copyRich': void this.copyRich(); return
      case 'file.reveal': if (this.activeDoc?.path) void this.api.revealInFinder(this.activeDoc.path); return
      case 'view.edit': this.setViewMode('edit'); return
      case 'view.split': this.setViewMode('split'); return
      case 'view.read': this.setViewMode('read'); return
      case 'view.toggleSidebar':
        this.store.set({ sidebarVisible: !s.sidebarVisible || s.focusMode, focusMode: false })
        this.scheduleSession()
        return
      case 'view.focusMode': this.store.set({ focusMode: !s.focusMode }); return
      case 'view.typewriter':
        void this.updateSettings({ typewriter: !s.settings.typewriter })
        this.toast(t(s.settings.typewriter ? 'typewriter.off' : 'typewriter.on'))
        return
      case 'view.wordCount': if (id) this.setStatsOpen(!s.statsOpen); return
      case 'view.zoomIn': this.zoom(1); return
      case 'view.zoomOut': this.zoom(-1); return
      case 'view.zoomReset': this.zoom(null); return
      case 'nav.quickOpen': this.setOverlay(s.overlay === 'quickOpen' ? null : 'quickOpen'); return
      case 'nav.commandPalette': this.setOverlay(s.overlay === 'palette' ? null : 'palette'); return
      case 'nav.searchFolder': this.showSidebar('search'); return
      case 'nav.nextTab': this.stepTab(1); return
      case 'nav.prevTab': this.stepTab(-1); return
      case 'app.settings': this.setOverlay('settings'); return
      case 'insert.diagram': this.drawAtCursor(); return
      case 'app.dictate': if (s.dictation) this.finishDictation(); else this.startDictation('toggle'); return
      case 'app.shortcuts': this.setOverlay('shortcuts'); return
      default: this.runEditorCommand(cmd)
    }
  }

  private runEditorCommand(cmd: EditorCommand): void {
    if (cmd === 'edit.undo' || cmd === 'edit.redo') {
      // The menu owns Cmd+Z, so plain inputs need their native undo triggered by hand.
      if (isTextField(document.activeElement)) {
        document.execCommand(cmd === 'edit.undo' ? 'undo' : 'redo')
        return
      }
    }
    if (!this.store.get().activeId) return
    if (this.store.get().viewMode === 'read') {
      if (cmd === 'edit.find') this.setPreviewFind(true)
      else if (cmd === 'edit.undo' || cmd === 'edit.redo') this.editor.exec(cmd)
      else if (cmd === 'edit.replace') {
        this.setViewMode('split')
        this.editor.exec(cmd)
      }
      return
    }
    this.editor.exec(cmd)
  }
}

const isUndo = (cmd: AppCommand): boolean => cmd === 'edit.undo' || cmd === 'edit.redo'
const isTextField = (el: Element | null): boolean => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
