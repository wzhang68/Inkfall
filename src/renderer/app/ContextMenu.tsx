import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface MenuItem {
  label: string
  run: () => void
  danger?: boolean
  disabled?: boolean
}
export interface MenuState {
  x: number
  y: number
  items: MenuItem[]
}

export function ContextMenu({ x, y, items, onClose }: MenuState & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect()
    setPos({ left: Math.min(x, innerWidth - width - 8), top: Math.min(y, innerHeight - height - 8) })
    ref.current!.focus()
  }, [x, y])

  useEffect(() => {
    const outside = (e: Event): void => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') onClose()
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? i + 1 : i < 0 ? buttons.length - 1 : i - 1
    buttons[(next + buttons.length) % buttons.length]?.focus()
  }

  // Portalled events still bubble through React parents (tabs, tree rows); keep them here.
  return createPortal(
    <div ref={ref} className="context-menu" role="menu" tabIndex={-1} style={pos} onKeyDown={onKeyDown}
      onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}>
      {items.map((it) => (
        <button key={it.label} role="menuitem" className={it.danger ? 'danger' : ''} disabled={it.disabled}
          onClick={(e) => { e.stopPropagation(); onClose(); it.run() }}>
          {it.label}
        </button>
      ))}
    </div>,
    document.body
  )
}
