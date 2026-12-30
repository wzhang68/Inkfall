import { borderPoint, sizeOf, type Diagram, type DiagramEdge, type DiagramNode, type EdgeStyle, type Point, type Shape } from './model'

export const SHAPES: [Shape, string][] = [
  ['rect', '矩形（步骤）'], ['round', '圆角矩形'], ['stadium', '体育场形（开始/结束）'], ['diamond', '菱形（判断）'], ['circle', '圆形'], ['cylinder', '圆柱（数据库）']
]
export const EDGE_STYLES: [EdgeStyle, string][] = [['arrow', '箭头'], ['line', '直线'], ['dotted', '虚线箭头'], ['thick', '粗箭头']]

/** Outline of a shape centred on 0,0. */
export function Outline({ shape, w, h }: { shape: Shape; w: number; h: number }) {
  const x = -w / 2
  const y = -h / 2
  switch (shape) {
    case 'diamond': return <polygon points={`0,${y} ${-x},0 0,${-y} ${x},0`} />
    case 'circle': return <ellipse rx={w / 2} ry={h / 2} />
    case 'cylinder': {
      const r = Math.min(9, h / 5)
      return <path d={`M${x},${y + r}a${w / 2},${r} 0 0 1 ${w},0v${h - 2 * r}a${w / 2},${r} 0 0 1 ${-w},0zM${x},${y + r}a${w / 2},${r} 0 0 0 ${w},0`} />
    }
    default: return <rect x={x} y={y} width={w} height={h} rx={shape === 'rect' ? 2 : shape === 'round' ? Math.min(10, h / 4) : h / 2} />
  }
}

export function ShapeIcon({ shape }: { shape: Shape }) {
  const round = shape === 'circle'
  return (
    <svg width="20" height="16" viewBox="-10 -8 20 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
      <Outline shape={shape} w={round ? 13 : 17} h={shape === 'diamond' || shape === 'cylinder' || round ? 13 : 10} />
    </svg>
  )
}

export function NodeShape({ node, hideText }: { node: DiagramNode; hideText: boolean }) {
  const { w, h } = sizeOf(node)
  const lines = node.text.split('\n')
  return (
    <>
      <g className="dg-shape"><Outline shape={node.shape} w={w} h={h} /></g>
      {!hideText && (
        <text className="dg-text" textAnchor="middle">
          {lines.map((l, i) => <tspan key={i} x={0} y={(i - (lines.length - 1) / 2) * 20 + 5 + (node.shape === 'cylinder' ? 4 : 0)}>{l || '\u00a0'}</tspan>)}
        </text>
      )}
    </>
  )
}

export interface EdgePath {
  d: string
  middle: Point
}

/** Several edges between the same two nodes are bent apart so that each stays visible and clickable. */
export function edgePaths({ nodes, edges }: Diagram): Map<string, EdgePath> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const pairs = Map.groupBy(edges, (e: DiagramEdge) => [e.from, e.to].sort().join('\n'))
  const out = new Map<string, EdgePath>()
  for (const group of pairs.values()) {
    group.forEach((e, i) => {
      const a = byId.get(e.from)
      const b = byId.get(e.to)
      if (!a || !b) return
      if (a === b) {
        const { w, h } = sizeOf(a)
        const r = 26 + i * 14
        const x = a.x + w / 4
        const y = a.y - h / 2
        out.set(e.id, { d: `M${x},${y}C${x},${y - r * 1.6} ${x + r * 2},${y - r} ${a.x + w / 2},${a.y}`, middle: { x: x + r, y: y - r * 0.8 } })
        return
      }
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
      // Measured from the same end for both directions, otherwise opposite edges would coincide.
      const flip = e.from < e.to ? 1 : -1
      const bend = (i - (group.length - 1) / 2) * 70 * flip
      const control = { x: mid.x - ((b.y - a.y) / length) * bend, y: mid.y + ((b.x - a.x) / length) * bend }
      const p = borderPoint(a, control)
      const q = borderPoint(b, control)
      out.set(e.id, {
        d: `M${p.x},${p.y}Q${control.x},${control.y} ${q.x},${q.y}`,
        middle: { x: (p.x + 2 * control.x + q.x) / 4, y: (p.y + 2 * control.y + q.y) / 4 }
      })
    })
  }
  return out
}
