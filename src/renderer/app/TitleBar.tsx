import { useEffect, useRef, useState } from 'react'
import type { AppCommand, ViewMode } from '@shared/types'
import { ContextMenu, type MenuState } from './ContextMenu'
import { tooltip } from './commands'
import { Icon, type IconName } from './icons'
import { isMac, REVEAL } from './keyLabel'
import { app } from './instance'
import { useApp } from './store'

const MODES: { mode: ViewMode; cmd: AppCommand; icon: IconName }[] = [
  { mode: 'edit', cmd: 'view.edit', icon: 'edit' },
  { mode: 'split', cmd: 'view.split', icon: 'split' },
  { mode: 'read', cmd: 'view.read', icon: 'read' }
]

export function TitleBar() {
  const viewMode = useApp((s) => s.viewMode)
  return (
    <header className="titlebar">
      {!isMac && (
        <button className="icon-btn" title="菜单" aria-label="菜单" onClick={(e) => {
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          window.api.showMenu({ x: left, y: bottom })
        }}>
          <Icon name="menu" />
        </button>
      )}
      <button className="icon-btn" title={tooltip('view.toggleSidebar')} onClick={() => app.run('view.toggleSidebar')}>
        <Icon name="sidebar" />
      </button>
      <Tabs />
      <button className="icon-btn" title={tooltip('file.new')} onClick={() => app.run('file.new')}>
        <Icon name="plus" />
      </button>
      <div className="drag-space" />
      <div className="segmented" role="group" aria-label="视图模式">
        {MODES.map(({ mode, cmd, icon }) => (
          <button key={mode} title={tooltip(cmd)} aria-pressed={viewMode === mode} onClick={() => app.run(cmd)}>
            <Icon name={icon} />
          </button>
        ))}
      </div>
    </header>
  )
}

function Tabs() {
  const docs = useApp((s) => s.docs)
  const activeId = useApp((s) => s.activeId)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const dragged = useRef<string | null>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, docs.length])

  return (
    <div className="tabs" role="tablist" ref={list}>
      {docs.map((d, i) => (
        <div
          key={d.id} className="tab" role="tab" tabIndex={0} aria-selected={d.id === activeId} title={d.path ?? d.name} draggable
          onMouseDown={(e) => { if (e.button === 0) void app.activate(d.id) }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void app.activate(d.id) }}
          onAuxClick={(e) => { if (e.button === 1) void app.closeTab(d.id) }}
          onDragStart={(e) => { dragged.current = d.id; e.dataTransfer.effectAllowed = 'move' }}
          onDragEnd={() => { dragged.current = null }}
          onDragOver={(e) => {
            if (!dragged.current) return
            e.preventDefault()
            if (dragged.current !== d.id) app.moveTab(dragged.current, i)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({
              x: e.clientX, y: e.clientY,
              items: [
                { label: '关闭', run: () => void app.closeTab(d.id) },
                { label: '关闭其他标签页', run: () => void app.closeOthers(d.id), disabled: docs.length < 2 },
                ...(d.path ? [
                  { label: REVEAL, run: () => void window.api.revealInFinder(d.path!) },
                  { label: '复制路径', run: () => void navigator.clipboard.writeText(d.path!) }
                ] : [])
              ]
            })
          }}
        >
          <span className="tab-name">{d.name}</span>
          <button className={`tab-close${d.dirty ? ' dirty' : ''}`} tabIndex={-1} aria-label={`关闭 ${d.name}`}
            onMouseDown={(e) => e.stopPropagation()} onClick={() => void app.closeTab(d.id)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
