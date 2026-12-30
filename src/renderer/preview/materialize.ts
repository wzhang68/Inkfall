import { prepareMedia } from './images'
import { MARKER_ATTR, markerHtml, parseMarker } from './marker'
import { sanitizeDocument } from './sanitize'
import type { PlacedBlock } from './types.internal'
import { createWidgets, type RenderMode } from './widgets'

export interface MaterializeOptions {
  docPath: string | null
  mode: RenderMode
  brokenUrls: ReadonlySet<string>
}

/** Turns parsed blocks into sanitised DOM nodes, one array per block. */
export function materialize(blocks: PlacedBlock[], options: MaterializeOptions): Node[][] {
  const holders = sanitizeBlocks(blocks)
  const elements = createWidgets(blocks.flatMap(({ block }) => block.widgets), options.mode)
  let firstWidget = 0
  return blocks.map((placed, i) => {
    const { widgets } = placed.block
    const holder = holders[i]!
    resolveMarkers(placed, holder, elements.slice(firstWidget, firstWidget + widgets.length))
    firstWidget += widgets.length
    prepareMedia(holder, options.docPath, options.brokenUrls)
    return [...holder.childNodes].filter((node) => node.nodeType !== Node.TEXT_NODE || node.nodeValue!.trim() !== '')
  })
}

/** One DOMPurify call for all blocks that are well-formed by construction, one each for the others. */
function sanitizeBlocks(blocks: PlacedBlock[]): ParentNode[] {
  const holders = new Array<ParentNode>(blocks.length)
  let batch = ''
  blocks.forEach(({ block }, index) => {
    if (block.rawHtml) holders[index] = sanitizeDocument(block.html)
    else batch += `<div${markerHtml({ kind: 'block', index })}>${block.html}</div>`
  })
  if (batch) {
    for (const holder of sanitizeDocument(batch).children) {
      const marker = parseMarker(holder.getAttribute(MARKER_ATTR))
      if (marker?.kind === 'block') holders[marker.index] = holder
    }
  }
  return holders
}

/** Replaces our markers by widgets, lines and ids. */
function resolveMarkers({ block, start, slugs }: PlacedBlock, holder: ParentNode, widgets: HTMLElement[]): void {
  let heading = 0
  for (const element of holder.querySelectorAll(`[${MARKER_ATTR}]`)) {
    const marker = parseMarker(element.getAttribute(MARKER_ATTR))
    element.removeAttribute(MARKER_ATTR)
    if (!marker || marker.kind === 'block') continue
    let target: Element = element
    if (marker.kind === 'widget') {
      target = widgets[marker.index]!
      element.replaceWith(target)
    } else if (marker.kind === 'heading') {
      target.id = slugs[heading++]!
      target.setAttribute(HEADING_ATTR, '')
    }
    if (marker.start >= 0) setLines(target, start + marker.start, start + marker.end)
  }
  if (block.rawHtml && holder.firstElementChild && !holder.firstElementChild.hasAttribute(LINE_ATTR) && block.lineCount > 0) {
    setLines(holder.firstElementChild, start, start + block.lineCount)
  }
}

export const LINE_ATTR = 'data-line'
export const LINE_END_ATTR = 'data-line-end'
export const HEADING_ATTR = 'data-heading'

export function setLines(element: Element, start: number, end: number): void {
  element.setAttribute(LINE_ATTR, String(start))
  element.setAttribute(LINE_END_ATTR, String(end))
}
