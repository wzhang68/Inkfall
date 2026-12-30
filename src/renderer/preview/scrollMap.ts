import type { BlockView, LineElement } from './blockView'

/** A place on the page whose source line is known: the top or the bottom edge of an element. */
interface Anchor {
  line: number
  element: Element
  edge: 'top' | 'bottom'
}

/**
 * Translates between source lines and vertical positions, interpolating between known places.
 * Positions are measured when asked for, by binary search, so they are right whatever images,
 * diagrams or a changed width have done to the layout.
 */
export class ScrollMap {
  private anchors: Anchor[] = []
  private lineCount = 0
  private isStale = false

  constructor(
    private readonly scroller: HTMLElement,
    private readonly content: HTMLElement,
    private readonly view: BlockView
  ) {}

  setLineCount(lineCount: number): void {
    this.lineCount = lineCount
    this.invalidate()
  }

  /** Call when elements were added, removed, shown or hidden. */
  invalidate(): void {
    this.isStale = true
  }

  private update(): void {
    if (!this.isStale) return
    this.isStale = false
    this.anchors = []
    for (const { lines, rawHtml } of this.view.lineElements()) {
      const visible = rawHtml ? lines.filter(({ element }) => isVisible(element)) : lines
      visible.forEach((line, i) => this.addElement(line, visible[i + 1]))
    }
  }

  private addElement({ element, start, end }: LineElement, next: LineElement | undefined): void {
    this.add({ line: start, element, edge: 'top' })
    const hasChildren = next !== undefined && element.contains(next.element)
    if (hasChildren) return
    const code = element.classList.contains('md-code') ? element.querySelector('code') : null
    if (code && end - start > 2) {
      this.add({ line: start + 1, element: code, edge: 'top' })
      this.add({ line: end - 1, element: code, edge: 'bottom' })
    }
    this.add({ line: end, element, edge: 'bottom' })
  }

  /** Lines strictly increase, from above 0. The start of an element replaces the end of the previous one on the same line. */
  private add(anchor: Anchor): void {
    if (anchor.line <= 0) return
    const last = this.anchors.at(-1)
    if (last && last.line === anchor.line && last.edge === 'bottom' && anchor.edge === 'top') this.anchors.pop()
    else if (last && last.line >= anchor.line) return
    this.anchors.push(anchor)
  }

  lineToTop(line: number): number {
    this.update()
    if (line <= 0) return 0
    if (line >= this.lineCount) return this.scroller.scrollHeight
    const after = firstIndex(this.anchors.length, (i) => this.anchors[i]!.line > line)
    const from = this.point(after - 1)
    const to = this.point(after)
    return interpolate(line, from.line, to.line, from.top, Math.max(from.top, to.top))
  }

  topToLine(top: number): number {
    this.update()
    if (top <= 0) return 0
    const after = firstIndex(this.anchors.length, (i) => this.topOf(this.anchors[i]!) > top)
    const from = this.point(after - 1)
    const to = this.point(after)
    return interpolate(top, from.top, to.top, from.line, to.line)
  }

  /** The document's own start and end surround the anchors. */
  private point(index: number): { line: number; top: number } {
    const anchor = this.anchors[index]
    if (anchor) return { line: anchor.line, top: this.topOf(anchor) }
    return index < 0 ? { line: 0, top: 0 } : { line: this.lineCount, top: this.scroller.scrollHeight }
  }

  private topOf({ element, edge }: Anchor): number {
    return element.getBoundingClientRect()[edge] - this.content.getBoundingClientRect().top
  }
}

function isVisible(element: Element): boolean {
  return element.checkVisibility?.() ?? true
}

/** First index in 0..length for which the test holds, given that it then holds for all later ones. */
function firstIndex(length: number, test: (index: number) => boolean): number {
  let low = 0
  let high = length
  while (low < high) {
    const middle = (low + high) >> 1
    if (test(middle)) high = middle
    else low = middle + 1
  }
  return low
}

function interpolate(x: number, x0: number, x1: number, y0: number, y1: number): number {
  if (x1 <= x0) return y0
  return y0 + (y1 - y0) * Math.min(1, Math.max(0, (x - x0) / (x1 - x0)))
}
