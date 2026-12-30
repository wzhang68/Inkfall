import { describe, expect, it } from 'vitest'
import { fromMermaid, insertFence, mermaidFences, replaceFence, toMermaid } from './mermaidText'
import { borderPoint, drawnDirection, emptyDiagram, freeId, sizeOf, type Diagram, type DiagramNode, type Point, type Shape } from './model'
import { recognize } from './recognize'

const node = (id: string, x: number, y: number, over: Partial<DiagramNode> = {}): DiagramNode => ({ id, shape: 'rect', text: id, x, y, ...over })
const edge = (from: string, to: string, over = {}) => ({ id: from + to, from, to, text: '', style: 'arrow' as const, ...over })
const diagram = (over: Partial<Diagram>): Diagram => ({ ...emptyDiagram(), ...over })

describe('toMermaid', () => {
  it('follows the direction and the order of the drawing', () => {
    const d = diagram({
      nodes: [node('C', 300, 200), node('B', 300, 0), node('A', 0, 100, { text: '开始', shape: 'stadium' })],
      edges: [edge('A', 'C', { text: '否' }), edge('A', 'B', { style: 'dotted' })]
    })
    expect(toMermaid(d)).toBe('flowchart LR\n  A([开始])\n  B[B]\n  C[C]\n  A -.-> B\n  A -->|否| C')
    expect(drawnDirection({ nodes: [node('A', 0, 300), node('B', 10, 0)], edges: [edge('A', 'B')] })).toBe('BT')
  })
  it('quotes and escapes what Mermaid would misread', () => {
    const texts = ['有改动?', 'a "b" <c> & #1', '两行\n文字', 'end', 'f(x) [1]', '', '100%', 'a;b|c']
    const d = diagram({ nodes: texts.map((text, i) => node(`N${i}`, 0, i * 100, { text })) })
    const text = toMermaid(d)
    expect(text).toContain('N3["end"]')
    expect(fromMermaid(text).nodes.map((n) => n.text)).toEqual(texts)
  })
  it('drops the style of a deleted node only', () => {
    const d = diagram({ nodes: [node('A', 0, 0)], extras: ['style A fill:#fff', 'style B fill:#000', '%% note'] })
    expect(toMermaid(d)).toBe('flowchart TD\n  A[A]\n  style A fill:#fff\n  %% note')
  })
})

describe('fromMermaid', () => {
  it('reads shapes, chains, groups and every link form', () => {
    const d = fromMermaid(`graph TB
      A[打开文件] --> B{有改动?}
      B -->|是| C[(保存)] --> D((完)); 
      B -- 否 --> D
      B -. 也许 .-> E(圆角) & F([体育场])
      E ==> F
      E --- my-node
      style A fill:#eee`)
    expect(d.direction).toBe('TD')
    expect(d.nodes.map((n) => [n.id, n.shape, n.text])).toEqual([
      ['A', 'rect', '打开文件'], ['B', 'diamond', '有改动?'], ['E', 'round', '圆角'], ['C', 'cylinder', '保存'],
      ['D', 'circle', '完'], ['F', 'stadium', '体育场'], ['my-node', 'rect', 'my-node']
    ].sort((a, b) => d.nodes.findIndex((n) => n.id === a[0]) - d.nodes.findIndex((n) => n.id === b[0])))
    expect(d.edges.map((e) => `${e.from}${e.style}${e.text}${e.to}`)).toEqual([
      'AarrowB', 'Barrow是C', 'CarrowD', 'Barrow否D', 'Bdotted也许E', 'Bdotted也许F', 'EthickF', 'Elinemy-node'
    ])
    expect(d.extras).toEqual(['style A fill:#eee'])
  })
  it('survives a round trip', () => {
    const once = toMermaid(fromMermaid('flowchart LR\n A --> B{x}\n B -->|"是?"| C\n C --> A\n A --> A'))
    expect(toMermaid(fromMermaid(once))).toBe(once)
    expect(once.match(/-->/g)).toHaveLength(4)
  })
  it.each([
    'sequenceDiagram\n A->>B: hi', 'flowchart TD\n subgraph x\n A\n end', 'flowchart TD\n A <--> B', 'flowchart TD\n A --x B',
    'flowchart TD\n A[[x]]', 'flowchart TD\n A:::big', 'flowchart TD\n A[x', '', '%%{init: {}}%%\nflowchart TD'
  ])('refuses what it cannot write back: %j', (s) => expect(() => fromMermaid(s)).toThrow())
  it('lays nodes out without overlaps, also in cycles', () => {
    const { nodes } = fromMermaid('flowchart TD\n A-->B\n A-->C\n A-->D\n B-->E\n C-->E\n E-->A')
    for (const a of nodes) for (const b of nodes) {
      if (a.id >= b.id) continue
      const s = sizeOf(a), t = sizeOf(b)
      expect(Math.abs(a.x - b.x) >= (s.w + t.w) / 2 || Math.abs(a.y - b.y) >= (s.h + t.h) / 2).toBe(true)
    }
    expect(nodes.find((n) => n.id === 'E')!.y).toBeGreaterThan(nodes.find((n) => n.id === 'B')!.y)
  })
})

describe('fences', () => {
  const doc = '# t\n\n```js\nx\n```\n\n- a\n\n  ```mermaid\n  flowchart TD\n    A\n  ```\n\nend'
  it('finds and replaces a block, keeping its indentation', () => {
    const [f, ...more] = mermaidFences(doc)
    expect(more).toEqual([])
    expect(f).toMatchObject({ start: 8, end: 11, body: 'flowchart TD\n  A' })
    expect(replaceFence(doc, f, 'flowchart LR\n  B')).toBe(doc.replace('TD\n    A', 'LR\n    B'))
  })
  it('inserts below the current line, never inside another block', () => {
    expect(insertFence('a\nb', 0, 'X').text).toBe('a\n\n```mermaid\nX\n```\n\nb')
    expect(insertFence('', 0, 'X')).toEqual({ text: '```mermaid\nX\n```\n', line: 0 })
    const { text } = insertFence('```js\ncode\nmore\n```\nz', 8, 'X')
    expect(text).toBe('```js\ncode\nmore\n```\n\n```mermaid\nX\n```\n\nz')
  })
})

describe('recognize', () => {
  /** Walks around corners with a hand tremor and leaves the outline slightly open. */
  const draw = (corners: Point[], steps = 14): Point[] => {
    let seed = 7
    const jitter = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6
    return corners.flatMap((a, i) => {
      const b = corners[(i + 1) % corners.length]
      return Array.from({ length: steps }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / steps + jitter(), y: a.y + ((b.y - a.y) * k) / steps + jitter() }))
    }).slice(0, -2)
  }
  const ellipse = (w: number, h: number): Point[] =>
    Array.from({ length: 24 }, (_, i) => ({ x: (w / 2) * Math.cos((i / 24) * 2 * Math.PI), y: (h / 2) * Math.sin((i / 24) * 2 * Math.PI) }))
  it.each<[Shape, Point[]]>([
    ['rect', draw([{ x: 0, y: 0 }, { x: 150, y: 5 }, { x: 146, y: 80 }, { x: -4, y: 76 }])],
    ['diamond', draw([{ x: 80, y: 0 }, { x: 160, y: 50 }, { x: 80, y: 100 }, { x: 0, y: 50 }])],
    ['circle', draw(ellipse(100, 92), 3)],
    ['stadium', draw(ellipse(180, 80), 3)]
  ])('sees a %s', (shape, points) => expect(recognize(points)).toMatchObject({ kind: 'shape', shape }))
  it('tells lines and dots apart', () => {
    expect(recognize([{ x: 0, y: 0 }, { x: 60, y: 10 }, { x: 120, y: 5 }])).toEqual({ kind: 'line' })
    expect(recognize([{ x: 0, y: 0 }, { x: 5, y: 4 }])).toBeNull()
  })
})

describe('geometry', () => {
  it('ends lines on the outline', () => {
    const { w } = sizeOf(node('A', 0, 0))
    expect(borderPoint(node('A', 0, 0), { x: 500, y: 0 })).toEqual({ x: w / 2, y: 0 })
    const d = node('A', 0, 0, { shape: 'diamond' })
    const p = borderPoint(d, { x: 100, y: 100 })
    expect(p.x / (sizeOf(d).w / 2) + p.y / (sizeOf(d).h / 2)).toBeCloseTo(1)
  })
  it('hands out unused ids', () => expect(freeId(['A', 'B', 'D'])).toBe('C'))
})
