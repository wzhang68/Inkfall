const MAX_RANGES = 5000
const BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,td,th,pre,dt,dd,summary,figcaption,div,section'

/** Case-insensitive matches in visible text. A match may span inline elements but not blocks. */
export function findRanges(root: Element, query: string): Range[] {
  const q = query.toLowerCase()
  if (!q) return []
  const out: Range[] = []
  let nodes: { node: Text; start: number }[] = []
  let text = ''
  let block: Element | null = null

  const locate = (pos: number, end: boolean): [Text, number] => {
    let i = nodes.length - 1
    while (i > 0 && (end ? nodes[i].start >= pos : nodes[i].start > pos)) i--
    return [nodes[i].node, pos - nodes[i].start]
  }
  const flush = (): void => {
    const hay = text.toLowerCase()
    // Lowercasing can change the length of a few exotic characters; offsets would be wrong then.
    if (hay.length === text.length) {
      for (let i = hay.indexOf(q); i >= 0 && out.length < MAX_RANGES; i = hay.indexOf(q, i + q.length)) {
        const r = document.createRange()
        r.setStart(...locate(i, false))
        r.setEnd(...locate(i + q.length, true))
        out.push(r)
      }
    }
    nodes = []
    text = ''
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (n) =>
    n.parentElement?.closest('.katex-mathml, button, svg, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    const b = node.parentElement?.closest(BLOCKS) ?? root
    if (b !== block) {
      flush()
      block = b
    }
    nodes.push({ node, start: text.length })
    text += node.data
  }
  flush()
  return out
}
