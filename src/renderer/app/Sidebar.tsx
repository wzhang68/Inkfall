import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '@shared/i18n'
import type { SearchHit, TreeNode } from '@shared/types'
import { ContextMenu, type MenuState } from './ContextMenu'
import { baseName, dirName, isInside } from '@shared/paths'
import { revealLabel, trashLabel } from './keyLabel'
import { tooltip } from './commands'
import { Icon, type IconName } from './icons'
import { app } from './instance'
import { useApp, type SidebarTab } from './store'

const TABS: { id: SidebarTab; icon: IconName }[] = [
  { id: 'files', icon: 'folder' },
  { id: 'outline', icon: 'outline' },
  { id: 'search', icon: 'search' }
]

export function Sidebar() {
  const tab = useApp((s) => s.sidebarTab)
  return (
    <aside className="sidebar">
      <div className="side-tabs" role="tablist">
        {TABS.map(({ id, icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => app.showSidebar(id)}>
            <Icon name={icon} size={14} />{t(`side.${id}`)}
          </button>
        ))}
      </div>
      <div className="side-body">
        {tab === 'files' && <Files />}
        {tab === 'outline' && <Outline />}
        {tab === 'search' && <FolderSearch />}
      </div>
      <button className="side-footer" title={tooltip('app.settings')} onClick={() => app.run('app.settings')}>
        <Icon name="settings" size={14} />{t('settings.title')}
      </button>
    </aside>
  )
}

function NoFolder() {
  return (
    <div className="side-empty">
      <p>{t('side.openFolderHint')}</p>
      <button className="btn" onClick={() => app.run('file.openFolder')}>{t('cmd.file.openFolder')}</button>
    </div>
  )
}

type Editing = { kind: 'rename'; path: string } | { kind: 'create'; dir: string }

function Files() {
  const tree = useApp((s) => s.tree)
  const folder = useApp((s) => s.folder)
  const activePath = useApp((s) => s.docs.find((d) => d.id === s.activeId)?.path ?? null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState<Editing | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)

  // Reveal the active file by opening its parent folders.
  useEffect(() => {
    if (!activePath || !folder || !isInside(activePath, folder)) return
    setExpanded((old) => {
      const next = new Set(old)
      for (let d = dirName(activePath); d.length > folder.length; d = dirName(d)) next.add(d)
      return next
    })
  }, [activePath, folder])

  if (!tree || !folder) return <NoFolder />

  const toggle = (path: string): void => setExpanded((old) => {
    const next = new Set(old)
    if (!next.delete(path)) next.add(path)
    return next
  })
  const create = (dir: string): void => {
    setExpanded((old) => new Set(old).add(dir))
    setEditing({ kind: 'create', dir })
  }
  const openMenu = (e: React.MouseEvent, node: TreeNode): void => {
    e.preventDefault()
    e.stopPropagation()
    const dir = node.children ? node.path : dirName(node.path)
    setMenu({
      x: e.clientX, y: e.clientY,
      items: [
        { label: t('side.newFile'), run: () => create(dir) },
        { label: revealLabel(), run: () => void window.api.revealInFinder(node.path) },
        { label: t('side.copyPath'), run: () => void navigator.clipboard.writeText(node.path) },
        ...(node === tree ? [] : [
          { label: t('side.rename'), run: () => setEditing({ kind: 'rename', path: node.path }) },
          { label: trashLabel(), danger: true, run: () => void app.trash(node) }
        ])
      ]
    })
  }

  const rows = (nodes: TreeNode[], depth: number): React.ReactNode =>
    nodes.map((n) => {
      const open = !!n.children && expanded.has(n.path)
      const indent = { paddingLeft: 10 + depth * 14 }
      return (
        <div key={n.path}>
          {editing?.kind === 'rename' && editing.path === n.path ? (
            <div className="tree-row" style={indent}>
              <NameInput initial={n.name} onDone={(name) => { setEditing(null); if (name) void app.rename(n.path, name) }} />
            </div>
          ) : (
            <button className="tree-row" style={indent} title={n.name} aria-expanded={n.children ? open : undefined}
              aria-current={n.path === activePath || undefined}
              onClick={() => (n.children ? toggle(n.path) : void app.openPath(n.path))}
              onContextMenu={(e) => openMenu(e, n)}>
              {n.children ? <span className={`twist${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span> : <Icon name="file" size={14} />}
              <span className="ellipsis">{n.name}</span>
            </button>
          )}
          {open && editing?.kind === 'create' && editing.dir === n.path && newRow(depth + 1)}
          {open && rows(n.children!, depth + 1)}
        </div>
      )
    })

  const newRow = (depth: number): React.ReactNode => (
    <div className="tree-row" style={{ paddingLeft: 10 + depth * 14 }}>
      <NameInput initial="" onDone={(name) => { if (editing?.kind === 'create' && name) void app.createFile(editing.dir, name); setEditing(null) }} />
    </div>
  )

  return (
    <>
      <div className="side-head" onContextMenu={(e) => openMenu(e, tree)}>
        <span className="ellipsis" title={folder}>{baseName(folder)}</span>
        <button className="icon-btn small" title={t('side.newFile')} onClick={() => create(folder)}><Icon name="plus" size={14} /></button>
        <button className="icon-btn small" title={t('side.closeFolder')} onClick={() => void app.openFolder(null)}><Icon name="close" size={12} /></button>
      </div>
      <div className="tree" onKeyDown={moveFocus} onContextMenu={(e) => openMenu(e, tree)}>
        {editing?.kind === 'create' && editing.dir === folder && newRow(0)}
        {rows(tree.children ?? [], 0)}
        {!tree.children?.length && !editing && <p className="side-empty">{t('side.noMarkdown')}</p>}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </>
  )
}

function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const finish = (name: string | null): void => {
    if (done.current) return
    done.current = true
    onDone(name?.trim() || null)
  }
  useEffect(() => {
    const dot = initial.lastIndexOf('.')
    ref.current!.focus()
    ref.current!.setSelectionRange(0, dot > 0 ? dot : initial.length)
  }, [initial])
  return (
    <input ref={ref} className="input name-input" defaultValue={initial} placeholder={t('side.fileName')} spellCheck={false}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(null)
      }} />
  )
}

function Outline() {
  const outline = useApp((s) => s.outline)
  const current = useApp((s) => {
    let hit = -1
    // +1.5: a heading counts as current once it reaches the first visible lines.
    for (let i = 0; i < s.outline.length && s.outline[i].line <= s.topLine + 1.5; i++) hit = i
    return hit
  })
  if (!outline.length) return <p className="side-empty">{t('side.noHeadings')}</p>
  const min = Math.min(...outline.map((o) => o.level))
  return (
    <nav className="tree" onKeyDown={moveFocus} aria-label={t('side.outline')}>
      {outline.map((o, i) => (
        <button key={o.slug + i} className={`tree-row outline-${o.level - min}`} style={{ paddingLeft: 14 + (o.level - min) * 14 }}
          aria-current={i === current || undefined} title={o.text} onClick={() => app.goToLine(o.line)}>
          <span className="ellipsis">{o.text || t('side.emptyHeading')}</span>
        </button>
      ))}
    </nav>
  )
}

function FolderSearch() {
  const folder = useApp((s) => s.folder)
  const { query, hits, busy } = useApp((s) => s.search)
  const [text, setText] = useState(query)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.select(), [])
  useEffect(() => {
    if (text === query) return
    const t = setTimeout(() => void app.searchFolder(text), 200)
    return () => clearTimeout(t)
  }, [text, query])

  if (!folder) return <NoFolder />
  const byFile = Map.groupBy(hits, (h) => h.path)
  return (
    <>
      <div className="side-search">
        <input ref={input} className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('side.searchIn', { name: baseName(folder) })} spellCheck={false} />
      </div>
      <div className="tree" onKeyDown={moveFocus}>
        {query && text === query && !busy && (
          <p className="side-note">{hits.length
            ? t('side.inFiles', { n: byFile.size, matches: t('side.matches', { n: hits.length, more: hits.length >= 500 ? '+' : '' }) })
            : t('side.noHits')}</p>
        )}
        {[...byFile].map(([path, list]) => (
          <div key={path}>
            <div className="hit-file ellipsis" title={path}>{path.slice(folder.length + 1)}</div>
            {list.map((h, i) => <Hit key={i} hit={h} />)}
          </div>
        ))}
      </div>
    </>
  )
}

function Hit({ hit }: { hit: SearchHit }) {
  // Keep the match visible in a narrow column.
  const from = Math.max(0, hit.start - 18)
  return (
    <button className="tree-row hit" title={hit.text.trim()} onClick={() => void app.openHit(hit)}>
      <span className="ellipsis">
        {from > 0 && '…'}{hit.text.slice(from, hit.start).trimStart()}<mark>{hit.text.slice(hit.start, hit.end)}</mark>{hit.text.slice(hit.end, hit.end + 80)}
      </span>
    </button>
  )
}

function moveFocus(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('button.tree-row')]
  const i = rows.indexOf(document.activeElement as HTMLElement)
  if (i < 0) return
  e.preventDefault()
  rows[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
}
