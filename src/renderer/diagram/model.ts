export type Shape = 'rect' | 'round' | 'stadium' | 'diamond' | 'circle' | 'cylinder'
export type EdgeStyle = 'arrow' | 'line' | 'dotted' | 'thick'
export type Direction = 'TD' | 'BT' | 'LR' | 'RL'

export interface DiagramNode {
  /** Mermaid id, kept when an existing diagram is edited */
  id: string
  shape: Shape
  text: string
  /** centre */
  x: number
  y: number
}
export interface DiagramEdge {
  id: string
  from: string
  to: string
  text: string
  style: EdgeStyle
}
export interface Diagram {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  /** null = follow the drawing */
  direction: Direction | null
  /** comments and style lines of an existing diagram, written back unchanged */
  extras: string[]
}

export const emptyDiagram = (): Diagram => ({ nodes: [], edges: [], direction: null, extras: [] })

export interface Point {
  x: number
  y: number
}

const LINE_HEIGHT = 20

/** Mermaid sizes nodes by their text, so the canvas does as well; there is no manual resizing. */
export function sizeOf({ shape, text }: Pick<DiagramNode, 'shape' | 'text'>): { w: number; h: number } {
  const lines = text.split('\n')
  const textWidth = Math.max(...lines.map((l) => [...l].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2e80 ? 15 : 8), 0)))
  const w = Math.max(100, textWidth + 36)
  const h = 28 + lines.length * LINE_HEIGHT
  if (shape === 'diamond') return { w: Math.max(130, textWidth * 1.4 + 60), h: h * 1.7 }
  if (shape === 'circle') {
    const d = Math.max(84, textWidth + 32, h + 12)
    return { w: d, h: d }
  }
  return shape === 'cylinder' ? { w, h: h + 18 } : { w, h }
}

/** Where the line from the centre of a node towards a point leaves its outline. */
export function borderPoint(node: DiagramNode, towards: Point): Point {
  const { w, h } = sizeOf(node)
  const dx = towards.x - node.x
  const dy = towards.y - node.y
  if (dx === 0 && dy === 0) return { x: node.x, y: node.y }
  const ax = Math.abs(dx) / (w / 2)
  const ay = Math.abs(dy) / (h / 2)
  const t = node.shape === 'diamond' ? 1 / (ax + ay) : node.shape === 'circle' ? 1 / Math.hypot(ax, ay) : 1 / Math.max(ax, ay)
  return { x: node.x + dx * t, y: node.y + dy * t }
}

/** A, B, … Z, A1, B1, … skipping ids in use. */
export function freeId(used: Iterable<string>): string {
  const taken = new Set(used)
  for (let n = 0; ; n++) {
    const id = String.fromCharCode(65 + (n % 26)) + (n < 26 ? '' : Math.floor(n / 26))
    if (!taken.has(id)) return id
  }
}

/** The direction most arrows were drawn in. */
export function drawnDirection({ nodes, edges }: Pick<Diagram, 'nodes' | 'edges'>): Direction {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  let dx = 0
  let dy = 0
  let across = 0
  let down = 0
  for (const e of edges) {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    if (!a || !b) continue
    dx += b.x - a.x
    dy += b.y - a.y
    across += Math.abs(b.x - a.x)
    down += Math.abs(b.y - a.y)
  }
  if (across === 0 && down === 0) {
    const spread = (v: number[]): number => Math.max(...v) - Math.min(...v)
    return nodes.length > 1 && spread(nodes.map((n) => n.x)) > spread(nodes.map((n) => n.y)) ? 'LR' : 'TD'
  }
  if (across > down) return dx >= 0 ? 'LR' : 'RL'
  return dy >= 0 ? 'TD' : 'BT'
}
