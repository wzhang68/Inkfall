import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'
import { t } from '@shared/i18n'
import { keyLabel, modKey } from '../app/keyLabel'
import { createPreview } from '../preview'
import { toMermaid } from './mermaidText'
import { drawnDirection, freeId, sizeOf, type Diagram, type DiagramEdge, type DiagramNode, type Direction, type EdgeStyle, type Point, type Shape } from './model'
import { recognize } from './recognize'
import { EDGE_STYLES, edgePaths, NodeShape, ShapeIcon, SHAPES } from './shapes'
import './diagram.css'

type Tool = 'select' | 'pen' | Shape
type Drag =
  | { kind: 'pan'; start: Point; view: View }
  | { kind: 'move'; start: Point; from: Diagram; moved: boolean }
  | { kind: 'connect'; from: string; to: Point }
  | { kind: 'stroke'; points: Point[] }
interface View { x: number; y: number; k: number }

const GRID = 10
const snap = (v: number): number => Math.round(v / GRID) * GRID
const HANDLES: [string, number, number][] = [['top', 0, -1], ['right', 1, 0], ['bottom', 0, 1], ['left', -1, 0]]
const DIRECTIONS: Direction[] = ['TD', 'LR', 'BT', 'RL']

/** What the app can ask of an open editor. */
export interface DiagramSession {
  undo(): void
  redo(): void
  /** Mermaid text, or null if there is nothing worth keeping */
  unsaved(): string | null
}

interface Props {
  initial: Diagram
  /** an existing diagram is being changed */
  editing: boolean
  dark: boolean
  onDone(mermaid: string): void
  onCancel(changed: boolean): void
  onSession(session: DiagramSession | null): void
}

/** State that event handlers can read before React has rendered again; pointer events arrive faster than that. */
function useLatest<T>(initial: T): [T, (v: T) => void, () => T] {
  const [value, setValue] = useState(initial)
  const ref = useRef(initial)
  const set = useCallback((v: T): void => {
    ref.current = v
    setValue(v)
  }, [])
  return [value, set, useCallback(() => ref.current, [])]
}

export function DiagramEditor({ initial, editing, dark, onDone, onCancel, onSession }: Props) {
  const [history, setHistory] = useState<{ past: Diagram[]; now: Diagram; future: Diagram[] }>({ past: [], now: initial, future: [] })
  /** the diagram while something is being dragged, not yet in the history */
  const [draft, setDraft, latestDraft] = useLatest<Diagram | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [textOf, setTextOf] = useState<string | null>(null)
  const [drag, setDrag, latestDrag] = useLatest<Drag | null>(null)
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 })
  const [hint, setHint] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)

  const d = draft ?? history.now
  const code = useMemo(() => toMermaid(history.now), [history.now])
  const paths = useMemo(() => edgePaths(d), [d])
  const changed = history.now !== initial

  const commit = useCallback((next: Diagram): void => {
    setDraft(null)
    setHistory((h) => (next === h.now ? h : { past: [...h.past.slice(-199), h.now], now: next, future: [] }))
  }, [setDraft])
  const undo = useCallback((): void => {
    setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future] } : h))
    setTextOf(null)
  }, [])
  const redo = useCallback((): void => {
    setHistory((h) => (h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h))
  }, [])

  const unsaved = useRef<() => string | null>(() => null)
  unsaved.current = () => (changed && history.now.nodes.length ? code : null)
  useEffect(() => {
    onSession({ undo, redo, unsaved: () => unsaved.current() })
    return () => onSession(null)
  }, [onSession, undo, redo])

  const fit = useCallback((diagram: Diagram): void => {
    const { width, height } = canvas.current!.getBoundingClientRect()
    if (!diagram.nodes.length) {
      setView({ x: width / 2, y: height / 2, k: 1 })
      return
    }
    const boxes = diagram.nodes.map((n) => ({ n, s: sizeOf(n) }))
    const left = Math.min(...boxes.map(({ n, s }) => n.x - s.w / 2))
    const right = Math.max(...boxes.map(({ n, s }) => n.x + s.w / 2))
    const top = Math.min(...boxes.map(({ n, s }) => n.y - s.h / 2))
    const bottom = Math.max(...boxes.map(({ n, s }) => n.y + s.h / 2))
    const k = Math.min(1, (width - 100) / (right - left), (height - 140) / (bottom - top))
    setView({ x: width / 2 - ((left + right) / 2) * k, y: height / 2 - ((top + bottom) / 2) * k, k })
  }, [])
  useLayoutEffect(() => {
    fit(initial)
    root.current!.focus()
  }, [fit, initial])

  useEffect(() => {
    if (!hint) return
    const t = setTimeout(() => setHint(''), 4000)
    return () => clearTimeout(t)
  }, [hint])

  // ---------------------------------------------------------------- changing the diagram

  const addNode = (base: Diagram, shape: Shape, at: Point): { next: Diagram; id: string } => {
    const id = freeId(base.nodes.map((n) => n.id))
    return { next: { ...base, nodes: [...base.nodes, { id, shape, text: '', x: snap(at.x), y: snap(at.y) }] }, id }
  }
  const addEdge = (base: Diagram, from: string, to: string): Diagram => {
    const style: EdgeStyle = 'arrow'
    return { ...base, edges: [...base.edges, { id: crypto.randomUUID(), from, to, text: '', style }] }
  }
  const place = (shape: Shape, at: Point): void => {
    const { next, id } = addNode(d, shape, at)
    commit(next)
    setSelected(new Set([id]))
    setTextOf(id)
  }
  /** Ends a connection: on a node it links, on empty canvas it also creates the node. */
  const connect = (from: string, at: Point, target: DiagramNode | undefined): void => {
    if (target) {
      if (target.id === from) return
      commit(addEdge(d, from, target.id))
      setSelected(new Set())
      return
    }
    const { next, id } = addNode(d, 'rect', at)
    commit(addEdge(next, from, id))
    setSelected(new Set([id]))
    setTextOf(id)
  }
  const removeSelected = (): void => {
    if (!selected.size) return
    commit({
      ...d,
      nodes: d.nodes.filter((n) => !selected.has(n.id)),
      edges: d.edges.filter((e) => !selected.has(e.id) && !selected.has(e.from) && !selected.has(e.to))
    })
    setSelected(new Set())
  }
  const patchNodes = (patch: Partial<DiagramNode>): void =>
    commit({ ...d, nodes: d.nodes.map((n) => (selected.has(n.id) ? { ...n, ...patch } : n)) })
  const patchEdges = (patch: (e: DiagramEdge) => Partial<DiagramEdge>): void =>
    commit({ ...d, edges: d.edges.map((e) => (selected.has(e.id) ? { ...e, ...patch(e) } : e)) })
  const setText = (id: string, text: string): void => {
    setTextOf(null)
    root.current?.focus()
    const old = d.nodes.find((n) => n.id === id)?.text ?? d.edges.find((e) => e.id === id)?.text
    if (old === undefined || old === text) return
    commit({
      ...d,
      nodes: d.nodes.map((n) => (n.id === id ? { ...n, text } : n)),
      edges: d.edges.map((e) => (e.id === id ? { ...e, text } : e))
    })
  }

  // ---------------------------------------------------------------- pointer

  const toWorld = (e: { clientX: number; clientY: number }): Point => {
    const box = canvas.current!.getBoundingClientRect()
    return { x: (e.clientX - box.left - view.x) / view.k, y: (e.clientY - box.top - view.y) / view.k }
  }
  const nodeAt = (p: Point, margin = 0): DiagramNode | undefined =>
    d.nodes.findLast((n) => {
      const { w, h } = sizeOf(n)
      return Math.abs(p.x - n.x) <= w / 2 + margin && Math.abs(p.y - n.y) <= h / 2 + margin
    })

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 && e.button !== 1) return
    // Lets an open text field finish through its blur handler.
    root.current!.focus()
    const target = e.target as Element
    const world = toWorld(e)
    canvas.current!.setPointerCapture(e.pointerId)
    if (e.button === 1) {
      setDrag({ kind: 'pan', start: { x: e.clientX, y: e.clientY }, view })
      return
    }
    if (tool === 'pen') {
      setDrag({ kind: 'stroke', points: [world] })
      return
    }
    if (tool !== 'select') {
      place(tool, world)
      setTool('select')
      return
    }
    const handle = target.closest('[data-handle]')?.getAttribute('data-handle')
    if (handle) {
      setDrag({ kind: 'connect', from: handle, to: world })
      return
    }
    const id = target.closest('[data-id]')?.getAttribute('data-id')
    if (!id) {
      setSelected(new Set())
      setDrag({ kind: 'pan', start: { x: e.clientX, y: e.clientY }, view })
      return
    }
    const next = new Set(e.shiftKey || selected.has(id) ? selected : [])
    if (e.shiftKey && selected.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
    setDrag({ kind: 'move', start: world, from: d, moved: false })
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const drag = latestDrag()
    // A move without a pressed button is not part of the drag, whatever sent it.
    if (!drag || e.buttons === 0) return
    const world = toWorld(e)
    if (drag.kind === 'pan') setView({ ...drag.view, x: drag.view.x + e.clientX - drag.start.x, y: drag.view.y + e.clientY - drag.start.y })
    else if (drag.kind === 'connect') setDrag({ ...drag, to: world })
    else if (drag.kind === 'stroke') setDrag({ ...drag, points: [...drag.points, world] })
    else {
      const dx = world.x - drag.start.x
      const dy = world.y - drag.start.y
      if (!drag.moved && Math.hypot(dx, dy) * view.k < 4) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      setDraft({ ...drag.from, nodes: drag.from.nodes.map((n) => (selected.has(n.id) ? { ...n, x: snap(n.x + dx), y: snap(n.y + dy) } : n)) })
    }
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>): void => {
    const drag = latestDrag()
    if (!drag) return
    setDrag(null)
    const moved = latestDraft()
    if (drag.kind === 'move' && moved) commit(moved)
    if (drag.kind === 'connect') {
      const world = toWorld(e)
      const source = d.nodes.find((n) => n.id === drag.from)
      // A click on the handle, or a drag that never left the node, is not a connection.
      if (source && nodeAt(world, 18) !== source) connect(drag.from, world, nodeAt(world, 10))
    }
    if (drag.kind === 'stroke') finishStroke(drag.points)
  }

  const finishStroke = (points: Point[]): void => {
    const from = nodeAt(points[0], 22)
    const to = nodeAt(points.at(-1)!, 22)
    const seen = recognize(points)
    if (!seen) return
    if (from && to && from !== to) connect(from.id, points.at(-1)!, to)
    else if (seen.kind === 'shape' && !(from && from === to)) place(seen.shape, seen.center)
    else if (from && !to) connect(from.id, points.at(-1)!, undefined)
    else if (!from) setHint(t(to ? 'dg.lineHint' : 'dg.unclear'))
  }

  const onDoubleClick = (e: React.MouseEvent): void => {
    if (tool !== 'select') return
    // The canvas captured the pointer, so it is the target of this event whatever was clicked.
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-id]')?.getAttribute('data-id')
    if (id) setTextOf(id)
    else place('rect', toWorld(e))
  }

  const zoomAt = (factor: number, center?: { clientX: number; clientY: number }): void => {
    const box = canvas.current!.getBoundingClientRect()
    const cx = center ? center.clientX - box.left : box.width / 2
    const cy = center ? center.clientY - box.top : box.height / 2
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.25, v.k * factor))
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k }
    })
  }
  const onWheel = (e: WheelEvent): void => {
    // Pinching arrives as a wheel event with ctrlKey.
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY / 200), e)
    else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.nativeEvent.isComposing || (e.target as Element).matches('textarea, select')) return
    const key = e.key.toLowerCase()
    if (key === 'escape') {
      e.preventDefault()
      if (drag || tool !== 'select' || selected.size) {
        setDrag(null)
        setDraft(null)
        setTool('select')
        setSelected(new Set())
      } else onCancel(changed)
    } else if (key === 'enter' && modKey(e)) {
      if (d.nodes.length) onDone(code)
    } else if (key === 'backspace' || key === 'delete') removeSelected()
    else if (key === 'enter' && selected.size === 1 && !(e.target as Element).matches('button')) {
      e.preventDefault()
      setTextOf([...selected][0])
    } else if (key === 'a' && modKey(e)) {
      e.preventDefault()
      setSelected(new Set(d.nodes.map((n) => n.id)))
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      if (key === 'v') setTool('select')
      if (key === 'p') setTool('pen')
    }
  }

  // ---------------------------------------------------------------- view

  const nodesPicked = d.nodes.filter((n) => selected.has(n.id))
  const edgesPicked = d.edges.filter((e) => selected.has(e.id))
  const connecting = drag?.kind === 'connect' ? d.nodes.find((n) => n.id === drag.from) : undefined
  const texting = textOf ? (d.nodes.find((n) => n.id === textOf) ?? d.edges.find((e) => e.id === textOf)) : undefined
  const toolButton = (kind: Tool, title: string, content: React.ReactNode): React.ReactNode => (
    <button key={kind} title={title} aria-label={title} aria-pressed={tool === kind} onClick={() => { setTool(kind); root.current!.focus() }}>{content}</button>
  )

  return (
    <div className="diagram" role="dialog" aria-modal aria-label={t('dg.title')} tabIndex={-1} ref={root} onKeyDown={onKeyDown}>
      <header className="dg-bar">
        <div className="dg-group">
          {toolButton('select', `${t('dg.selectTitle')}  V`, t('dg.select'))}
          {toolButton('pen', `${t('dg.penTitle')}  P`, t('dg.pen'))}
        </div>
        <div className="dg-group">{SHAPES.map((shape) => toolButton(shape, t(`dg.${shape}`), <ShapeIcon shape={shape} />))}</div>
        <div className="dg-group">
          <button title={`${t('cmd.edit.undo')}  ${keyLabel('⌘Z')}`} disabled={!history.past.length} onClick={undo}>{t('cmd.edit.undo')}</button>
          <button title={`${t('cmd.edit.redo')}  ${keyLabel('⇧⌘Z')}`} disabled={!history.future.length} onClick={redo}>{t('cmd.edit.redo')}</button>
        </div>
        <label className="dg-direction">
          <span>{t('dg.direction')}</span>
          <select className="input" value={d.direction ?? ''} onChange={(e) => commit({ ...d, direction: (e.target.value || null) as Direction | null })}>
            <option value="">{t('dg.auto', { direction: t(`dg.${drawnDirection(d)}`) })}</option>
            {DIRECTIONS.map((v) => <option key={v} value={v}>{t(`dg.${v}`)}</option>)}
          </select>
        </label>
        <span className="dg-space" />
        <button className="btn" onClick={() => onCancel(changed)}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={!d.nodes.length} title={keyLabel('⌘↩')} onClick={() => onDone(code)}>{t(editing ? 'dg.update' : 'dg.insert')}</button>
      </header>
      <div className="dg-body">
        <div className={`dg-canvas tool-${tool === 'select' || tool === 'pen' ? tool : 'place'}${drag?.kind === 'pan' ? ' panning' : ''}`} ref={canvas}
          style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${20 * view.k}px ${20 * view.k}px` }}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { setDrag(null); setDraft(null) }}
          onMouseDown={(e) => { if (!(e.target as Element).closest('textarea')) e.preventDefault() }}
          onDoubleClick={onDoubleClick} onWheel={onWheel}>
          <svg width="100%" height="100%">
            <defs>
              <marker id="dg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                <path d="M0,0L10,5L0,10z" fill="context-stroke" />
              </marker>
            </defs>
            <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              {d.edges.map((e) => {
                const path = paths.get(e.id)
                return path && (
                  <g key={e.id} data-id={e.id} className={`dg-edge ${e.style}${selected.has(e.id) ? ' selected' : ''}`}>
                    <path className="dg-hit" d={path.d} />
                    <path className="dg-line" d={path.d} markerEnd={e.style === 'line' ? undefined : 'url(#dg-arrow)'} />
                    {e.text && textOf !== e.id && <text className="dg-text dg-label" textAnchor="middle" x={path.middle.x} y={path.middle.y + 5}>{e.text}</text>}
                  </g>
                )
              })}
              {d.nodes.map((n) => {
                const { w, h } = sizeOf(n)
                return (
                  <g key={n.id} data-id={n.id} className={`dg-node${selected.has(n.id) ? ' selected' : ''}`} transform={`translate(${n.x} ${n.y})`}>
                    <rect className="dg-hit" x={-w / 2 - 16} y={-h / 2 - 16} width={w + 32} height={h + 32} />
                    <NodeShape node={n} hideText={textOf === n.id} />
                    {tool === 'select' && HANDLES.map(([side, hx, hy]) => (
                      <circle key={side} className="dg-handle" data-handle={n.id} cx={hx * (w / 2 + 9)} cy={hy * (h / 2 + 9)} r={5.5} />
                    ))}
                  </g>
                )
              })}
              {connecting && drag?.kind === 'connect' && <path className="dg-preview" d={`M${connecting.x},${connecting.y}L${drag.to.x},${drag.to.y}`} markerEnd="url(#dg-arrow)" />}
              {drag?.kind === 'stroke' && <polyline className="dg-stroke" points={drag.points.map((p) => `${p.x},${p.y}`).join(' ')} />}
            </g>
          </svg>
          {texting && <TextField key={texting.id} item={texting} at={'shape' in texting ? texting : paths.get(texting.id)!.middle} view={view} onDone={(text) => setText(texting.id, text)} />}
          {!d.nodes.length && !drag && (
            <p className="dg-empty">{t('dg.empty')}<br />{t('dg.empty2')}</p>
          )}
          {(nodesPicked.length > 0 || edgesPicked.length > 0) && !drag && (
            <div className="dg-inspector" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              {nodesPicked.length > 0 && SHAPES.map((shape) => (
                <button key={shape} title={t('dg.changeTo', { shape: t(`dg.${shape}`) })} aria-label={t('dg.changeTo', { shape: t(`dg.${shape}`) })} aria-pressed={nodesPicked.every((n) => n.shape === shape)} onClick={() => patchNodes({ shape })}><ShapeIcon shape={shape} /></button>
              ))}
              {edgesPicked.length > 0 && (
                <>
                  {EDGE_STYLES.map((style) => (
                    <button key={style} aria-pressed={edgesPicked.every((e) => e.style === style)} onClick={() => patchEdges(() => ({ style }))}>{t(`dg.${style}`)}</button>
                  ))}
                  <button onClick={() => patchEdges((e) => ({ from: e.to, to: e.from }))}>{t('dg.reverse')}</button>
                </>
              )}
              {selected.size === 1 && <button onClick={() => setTextOf([...selected][0])}>{t('dg.editText')}</button>}
              <button className="danger" onClick={removeSelected}>{t('dg.delete')}</button>
            </div>
          )}
          <div className="dg-status" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <span role="status">{hint || t(tool === 'pen' ? 'dg.penHint' : tool === 'select' ? 'dg.selectHint' : 'dg.placeHint')}</span>
            <button aria-label={t('dg.zoomOut')} title={t('dg.zoomOut')} onClick={() => zoomAt(0.8)}>−</button>
            <button title={t('dg.fit')} onClick={() => fit(d)}>{Math.round(view.k * 100)}%</button>
            <button aria-label={t('dg.zoomIn')} title={t('dg.zoomIn')} onClick={() => zoomAt(1.25)}>＋</button>
          </div>
        </div>
        <Result code={code} empty={!history.now.nodes.length} dark={dark} />
      </div>
    </div>
  )
}

function TextField({ item, at, view, onDone }: { item: DiagramNode | DiagramEdge; at: Point; view: View; onDone: (text: string) => void }) {
  const [text, setText] = useState(item.text)
  const ref = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)
  const finish = (value: string): void => {
    if (done.current) return
    done.current = true
    onDone(value.trim())
  }
  // At once, so that the first characters of fast typists are not lost.
  useLayoutEffect(() => {
    ref.current!.focus()
    ref.current!.select()
  }, [])
  const { w } = 'shape' in item ? sizeOf({ ...item, text }) : { w: 120 }
  const rows = text.split('\n').length
  return (
    <textarea ref={ref} className="dg-input" value={text} rows={rows} placeholder={t('dg.textPlaceholder')} spellCheck={false} aria-label={t('dg.text')}
      style={{ left: at.x * view.k + view.x, top: at.y * view.k + view.y, width: Math.max(110, w - 16), transform: `translate(-50%, -50%) scale(${view.k})` }}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)} onBlur={() => finish(text)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        e.stopPropagation()
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          finish(text)
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          finish(item.text)
        }
      }} />
  )
}

/** What will end up in the document, drawn by the same code as the preview. */
function Result({ code, empty, dark }: { code: string; empty: boolean; dark: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const preview = useRef<ReturnType<typeof createPreview>>(null)
  useEffect(() => {
    const ignore = (): void => {}
    preview.current = createPreview(host.current!, { previewFontSize: 14, contentWidth: 0 }, {
      onOpenLink: ignore, onToggleTask: ignore, onScroll: ignore, onEditAt: ignore
    })
    return () => preview.current?.destroy()
  }, [])
  useEffect(() => preview.current?.setDark(dark), [dark])
  useEffect(() => {
    const timer = setTimeout(() => void preview.current?.render(empty ? '' : `\`\`\`mermaid\n${code}\n\`\`\``, null), 200)
    return () => clearTimeout(timer)
  }, [code, empty])
  return (
    <aside className="dg-result">
      <h2>{t('dg.result')}</h2>
      <div className="dg-render" ref={host} />
      <h2>{t('dg.code')}</h2>
      <pre>{empty ? '' : code}</pre>
      <p>{t('dg.layoutNote')}</p>
    </aside>
  )
}
