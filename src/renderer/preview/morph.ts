import { LINE_ATTR, LINE_END_ATTR } from './materialize'
import { diagramSources } from './widgets'

const POSITION_ATTRS = new Set([LINE_ATTR, LINE_END_ATTR])

/**
 * Changes the node on the page into the target while keeping every part that stayed the same, so
 * that editing one list item does not reload the images or drop the selection in the others.
 * Returns the node now on the page.
 */
export function morph(current: Node, target: Node): Node {
  if (current instanceof Text && target instanceof Text) {
    if (current.data !== target.data) current.data = target.data
    return current
  }
  if (!(current instanceof Element) || !(target instanceof Element) || !canMorph(current, target)) {
    ;(current as ChildNode).replaceWith(target)
    return target
  }
  syncAttributes(current, target)
  if (diagramSources.has(target)) {
    // An empty target has not been drawn yet: the previous drawing stays until it is.
    diagramSources.set(current, diagramSources.get(target)!)
    if (target.hasChildNodes()) current.replaceChildren(...target.childNodes)
  } else {
    morphChildren(current, target)
  }
  return current
}

function canMorph(current: Element, target: Element): boolean {
  if (current.tagName !== target.tagName || current.namespaceURI !== target.namespaceURI) return false
  if (diagramSources.has(current) !== diagramSources.has(target)) return false
  return !target.matches('img, video, audio, svg, .katex, .md-image-missing')
}

function morphChildren(current: Element, target: Element): void {
  const before = [...current.childNodes]
  const after = [...target.childNodes]
  let start = 0
  while (start < before.length && start < after.length && isSame(before[start]!, after[start]!)) {
    syncPositions(before[start]!, after[start]!)
    start++
  }
  let beforeEnd = before.length
  let afterEnd = after.length
  while (beforeEnd > start && afterEnd > start && isSame(before[beforeEnd - 1]!, after[afterEnd - 1]!)) {
    syncPositions(before[--beforeEnd]!, after[--afterEnd]!)
  }
  const end = before[beforeEnd] ?? null
  for (let i = start; i < afterEnd; i++) {
    if (i < beforeEnd) morph(before[i]!, after[i]!)
    else current.insertBefore(after[i]!, end)
  }
  for (let i = afterEnd; i < beforeEnd; i++) before[i]!.remove()
}

function syncAttributes(current: Element, target: Element): void {
  for (const name of current.getAttributeNames()) if (!target.hasAttribute(name)) current.removeAttribute(name)
  for (const { name, value } of target.attributes) if (current.getAttribute(name) !== value) current.setAttribute(name, value)
  // Once clicked, a checkbox no longer follows its attribute.
  if (current instanceof HTMLInputElement) current.checked = current.hasAttribute('checked')
}

/** Equal apart from line numbers. */
function isSame(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType) return false
  if (!(a instanceof Element) || !(b instanceof Element)) return a.nodeValue === b.nodeValue
  if (a.tagName !== b.tagName || !hasSameAttributes(a, b)) return false
  if (diagramSources.has(a) || diagramSources.has(b)) return diagramSources.get(a) === diagramSources.get(b)
  if (a instanceof HTMLInputElement && a.checked !== b.hasAttribute('checked')) return false
  if (a.childNodes.length !== b.childNodes.length) return false
  let childA = a.firstChild
  let childB = b.firstChild
  while (childA && childB) {
    if (!isSame(childA, childB)) return false
    childA = childA.nextSibling
    childB = childB.nextSibling
  }
  return true
}

function hasSameAttributes(a: Element, b: Element): boolean {
  if (a.attributes.length !== b.attributes.length) return false
  for (const { name, value } of a.attributes) {
    if (POSITION_ATTRS.has(name) ? !b.hasAttribute(name) : b.getAttribute(name) !== value) return false
  }
  return true
}

function syncPositions(current: Node, target: Node): void {
  if (!(current instanceof Element) || !(target instanceof Element)) return
  const targets = [target, ...target.querySelectorAll(`[${LINE_ATTR}]`)]
  const currents = [current, ...current.querySelectorAll(`[${LINE_ATTR}]`)]
  currents.forEach((element, i) => {
    for (const name of POSITION_ATTRS) {
      const value = targets[i]!.getAttribute(name)
      if (value !== null && element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
  })
}
