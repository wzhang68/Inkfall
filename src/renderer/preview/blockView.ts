import { matchKeys } from './diff'
import { HEADING_ATTR, LINE_ATTR, LINE_END_ATTR, materialize, setLines, type MaterializeOptions } from './materialize'
import { morph } from './morph'
import type { ParsedDocument, PlacedBlock } from './types.internal'

export interface LineElement {
  element: Element
  start: number
  end: number
}

/** A block with the nodes showing it. */
interface LiveBlock {
  key: string
  start: number
  slugs: string[]
  nodes: Node[]
  /** has raw HTML, so elements may be invisible (closed <details>) */
  rawHtml: boolean
  /** elements with a source line in document order; collected on first use */
  lines: LineElement[] | null
}

/** Keeps the children of a container in step with a parsed document, touching only what changed. */
export class BlockView {
  private live: LiveBlock[] = []

  constructor(private readonly container: HTMLElement) {}

  update({ blocks }: ParsedDocument, options: MaterializeOptions): void {
    const matches = matchKeys(
      this.live.map((live) => live.key),
      blocks.map(({ block }) => block.key)
    )
    const created = materialize(blocks.filter((_, i) => matches[i] === -1), options)

    const next: LiveBlock[] = []
    let createdIndex = 0
    let oldIndex = 0
    for (let i = 0; i < blocks.length; ) {
      if (matches[i] !== -1) {
        const live = this.live[matches[i]!]!
        reposition(live, blocks[i]!)
        next.push(live)
        oldIndex = matches[i]! + 1
        i++
        continue
      }
      // A run of new blocks takes the place of the old ones between its neighbours.
      let end = i
      while (end < blocks.length && matches[end] === -1) end++
      const oldEnd = end < blocks.length ? matches[end]! : this.live.length
      for (; i < end; i++) {
        const old = oldIndex < oldEnd ? this.live[oldIndex++]! : null
        next.push(replaceBlock(old, blocks[i]!, created[createdIndex++]!))
      }
    }
    this.live = next
    this.placeNodes()
  }

  clear(): void {
    this.live = []
    this.container.replaceChildren()
  }

  lineElements(): { lines: LineElement[]; rawHtml: boolean }[] {
    return this.live.map((live) => ({ lines: (live.lines ??= findLines(live.nodes)), rawHtml: live.rawHtml }))
  }

  private placeNodes(): void {
    const wanted = new Set<Node>()
    for (const { nodes } of this.live) for (const node of nodes) wanted.add(node)
    let position = this.container.firstChild
    const skipUnwanted = () => {
      while (position && !wanted.has(position)) {
        const unwanted = position
        position = position.nextSibling
        unwanted.remove()
      }
    }
    skipUnwanted()
    for (const node of wanted) {
      if (node === position) {
        position = position.nextSibling
        skipUnwanted()
      } else this.container.insertBefore(node, position)
    }
  }
}

function replaceBlock(old: LiveBlock | null, { block, start, slugs }: PlacedBlock, nodes: Node[]): LiveBlock {
  const canMorph = old?.nodes.length === 1 && nodes.length === 1
  return {
    key: block.key,
    start,
    slugs,
    nodes: canMorph ? [morph(old.nodes[0]!, nodes[0]!)] : nodes,
    rawHtml: block.rawHtml,
    lines: null
  }
}

/** The same block at another line, or with headings numbered differently. */
function reposition(live: LiveBlock, { start, slugs }: PlacedBlock): void {
  if (live.start !== start) {
    const shift = start - live.start
    live.lines ??= findLines(live.nodes)
    for (const line of live.lines) {
      line.start += shift
      line.end += shift
      setLines(line.element, line.start, line.end)
    }
    live.start = start
  }
  if (slugs.some((slug, i) => slug !== live.slugs[i])) {
    const headings = live.nodes.flatMap((node) => selectAll(node, `[${HEADING_ATTR}]`))
    headings.forEach((heading, i) => (heading.id = slugs[i]!))
    live.slugs = slugs
  }
}

function findLines(nodes: Node[]): LineElement[] {
  return nodes
    .flatMap((node) => selectAll(node, `[${LINE_ATTR}]`))
    .map((element) => ({
      element,
      start: Number(element.getAttribute(LINE_ATTR)),
      end: Number(element.getAttribute(LINE_END_ATTR))
    }))
}

function selectAll(node: Node, selector: string): Element[] {
  if (!(node instanceof Element)) return []
  return [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)]
}
