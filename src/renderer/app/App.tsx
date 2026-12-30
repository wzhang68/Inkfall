import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { t } from '@shared/i18n'
import { DiagramEditor } from '../diagram/DiagramEditor'
import { createEditor } from '../editor'
import { createPreview } from '../preview'
import { isMarkdown } from './controller'
import { DictationBar, useHoldToTalk } from './dictation'
import { app } from './instance'
import { Banner, StatusBar, Toasts, Welcome } from './chrome'
import { Overlays } from './overlays'
import { PreviewFind } from './PreviewFind'
import { Sidebar } from './Sidebar'
import { StatsPanel } from './stats'
import { store, useApp } from './store'
import { TitleBar } from './TitleBar'
import { Toolbar } from './Toolbar'

export function App() {
  const editorHost = useRef<HTMLDivElement>(null)
  const previewHost = useRef<HTMLDivElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const ready = useApp((s) => s.ready)
  const viewMode = useApp((s) => s.viewMode)
  const splitRatio = useApp((s) => s.splitRatio)
  const focusMode = useApp((s) => s.focusMode)
  const sidebar = useApp((s) => s.sidebarVisible && !s.focusMode)
  const hasDoc = useApp((s) => s.activeId !== null)
  const previewFind = useApp((s) => s.previewFind)
  const diagram = useApp((s) => s.diagram)
  const dark = useApp((s) => s.dark)
  // Nothing below is memoised, so rendering again from here translates everything.
  useApp((s) => s.settings.language)

  useEffect(() => {
    const { settings } = store.get()
    const editor = createEditor(editorHost.current!, settings, {
      onChange: app.onChange,
      onCursor: app.onCursor,
      onScroll: app.onEditorScroll,
      onImage: app.onImage,
      onOpenLink: (href) => void app.onOpenLink(href)
    })
    const preview = createPreview(previewHost.current!, settings, {
      onOpenLink: (href) => void app.onOpenLink(href),
      onToggleTask: app.onToggleTask,
      onScroll: app.onPreviewScroll,
      onEditAt: app.onEditAt,
      onEditDiagram: app.onEditDiagram
    })
    void app.start(editor, preview)

    const media = matchMedia('(prefers-color-scheme: dark)')
    const onScheme = (): void => app.setSystemDark(media.matches)
    onScheme()
    media.addEventListener('change', onScheme)
  }, [])

  // The panes were hidden while no document was open, so the editor could not measure itself.
  useEffect(() => {
    if (hasDoc) app.refreshLayout()
  }, [hasDoc])

  // Kept on <html> so the controller can switch panes synchronously before measuring them.
  useEffect(() => {
    document.documentElement.dataset.view = viewMode
  }, [viewMode])

  useEffect(() => {
    const allow = (e: DragEvent): void => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const drop = (e: DragEvent): void => {
      // The editor stops image drops it handles; everything that gets here is ours, prevented or not.
      if (!e.dataTransfer?.files.length) return
      e.preventDefault()
      void openDropped([...e.dataTransfer.files])
    }
    window.addEventListener('dragover', allow)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', allow)
      window.removeEventListener('drop', drop)
    }
  }, [])

  useHoldToTalk()

  useEffect(() => {
    if (!focusMode) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) app.run('view.focusMode')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode])

  const dragSplit = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const box = panes.current!.getBoundingClientRect()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => app.setSplitRatio((ev.clientX - box.left) / box.width)
    el.addEventListener('pointermove', move)
    el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), { once: true })
  }

  return (
    <div className={`app${focusMode ? ' focus-mode' : ''}`}>
      <TitleBar />
      <div className="body">
        {sidebar && <Sidebar />}
        <main className="main">
          <Banner />
          <div className="panes" ref={panes} style={{ '--split': splitRatio } as React.CSSProperties} hidden={!hasDoc}>
            <section className="pane pane-editor" aria-label={t('pane.editor')}>
              {!focusMode && <Toolbar />}
              <div className="host" ref={editorHost} />
            </section>
            <div className="splitter" role="separator" aria-orientation="vertical" aria-label={t('pane.resize')}
              onPointerDown={dragSplit} onDoubleClick={() => app.setSplitRatio(0.5)} />
            <section className="pane pane-preview" aria-label={t('pane.preview')}>
              {previewFind && <PreviewFind host={previewHost} />}
              <div className="host" ref={previewHost} />
            </section>
          </div>
          {ready && !hasDoc && <Welcome />}
        </main>
      </div>
      {!focusMode && <StatusBar />}
      {diagram && <DiagramEditor key={diagram.docId} initial={diagram.initial} editing={diagram.original !== null} dark={dark}
        onDone={app.finishDiagram} onCancel={app.cancelDiagram} onSession={app.setDiagramSession} />}
      <Overlays />
      <StatsPanel />
      <DictationBar />
      <Toasts />
    </div>
  )
}

async function openDropped(files: File[]): Promise<void> {
  let skipped = 0
  for (const f of files) {
    const item = await window.api.pathForDroppedFile(f)
    if (!item) skipped++
    else if (item.isDirectory) await app.openFolder(item.path)
    else if (isMarkdown(item.path)) await app.openPath(item.path)
    else skipped++
  }
  if (skipped) app.toast(t('drop.onlyMarkdown'))
}
