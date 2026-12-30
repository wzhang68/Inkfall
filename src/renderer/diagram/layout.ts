import { sizeOf, type Diagram, type DiagramNode } from './model'

const GAP_MAIN = 70
const GAP_CROSS = 40

/** Simple layered layout for diagrams that come without positions. */
export function autoLayout(d: Diagram): Diagram {
  const direction = d.direction ?? 'TD'
  const horizontal = direction === 'LR' || direction === 'RL'
  const sign = direction === 'BT' || direction === 'RL' ? -1 : 1
  const layers = assignLayers(d)

  const nodes: DiagramNode[] = []
  let main = 0
  for (const layer of layers) {
    const sizes = layer.map((n) => {
      const { w, h } = sizeOf(n)
      return horizontal ? { main: w, cross: h } : { main: h, cross: w }
    })
    const depth = Math.max(...sizes.map((s) => s.main))
    let cross = -(sizes.reduce((sum, s) => sum + s.cross, 0) + GAP_CROSS * (layer.length - 1)) / 2
    layer.forEach((n, i) => {
      const m = (main + depth / 2) * sign
      const c = cross + sizes[i].cross / 2
      cross += sizes[i].cross + GAP_CROSS
      nodes.push({ ...n, x: Math.round(horizontal ? m : c), y: Math.round(horizontal ? c : m) })
    })
    main += depth + GAP_MAIN
  }
  return { ...d, nodes }
}

function assignLayers({ nodes, edges }: Diagram): DiagramNode[][] {
  const out = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  for (const e of edges) if (e.from !== e.to) out.get(e.from)!.push(e.to)

  // Depth-first order without the edges that close a cycle, then longest path from the start.
  const state = new Map<string, 'open' | 'done'>()
  const back = new Set<string>()
  const order: string[] = []
  const visit = (id: string): void => {
    state.set(id, 'open')
    for (const next of out.get(id)!) {
      if (state.get(next) === 'open') back.add(`${id}\n${next}`)
      else if (!state.has(next)) visit(next)
    }
    state.set(id, 'done')
    order.unshift(id)
  }
  const targets = new Set(edges.filter((e) => e.from !== e.to).map((e) => e.to))
  for (const n of nodes) if (!targets.has(n.id)) visit(n.id)
  for (const n of nodes) if (!state.has(n.id)) visit(n.id)

  const depth = new Map(nodes.map((n) => [n.id, 0]))
  for (const id of order) {
    for (const next of out.get(id)!) {
      if (!back.has(`${id}\n${next}`)) depth.set(next, Math.max(depth.get(next)!, depth.get(id)! + 1))
    }
  }
  const layers: DiagramNode[][] = []
  for (const n of nodes) (layers[depth.get(n.id)!] ??= []).push(n)

  // Put children near their parents.
  for (let i = 1; i < layers.length; i++) {
    const above = new Map(layers[i - 1].map((n, k) => [n.id, k]))
    const weight = (n: DiagramNode): number => {
      const parents = edges.filter((e) => e.to === n.id && above.has(e.from)).map((e) => above.get(e.from)!)
      return parents.length ? parents.reduce((a, b) => a + b, 0) / parents.length : layers[i].indexOf(n)
    }
    const weights = new Map(layers[i].map((n) => [n.id, weight(n)]))
    layers[i].sort((a, b) => weights.get(a.id)! - weights.get(b.id)!)
  }
  return layers
}
