/**
 * The Markdown renderer has to tell our own markup from raw HTML written in the document, which goes
 * through the same sanitiser. Everything we emit carries this secret; classes, ids and markers
 * without it are dropped or renamed.
 */
export const NONCE = `mv${crypto.randomUUID().replaceAll('-', '')}`

export const MARKER_ATTR = 'data-app'

export type Marker =
  | { kind: 'line'; start: number; end: number }
  | { kind: 'heading'; start: number; end: number }
  | { kind: 'widget'; start: number; end: number; index: number }
  | { kind: 'block'; index: number }

export function markerValue(marker: Marker): string {
  const { kind } = marker
  const numbers = kind === 'block' ? [marker.index] : kind === 'widget' ? [marker.start, marker.end, marker.index] : [marker.start, marker.end]
  return [NONCE, kind, ...numbers].join(' ')
}

export function markerHtml(marker: Marker): string {
  return ` ${MARKER_ATTR}="${markerValue(marker)}"`
}

/** null when the value was not written by us */
export function parseMarker(value: string | null): Marker | null {
  const [nonce, kind, a, b, c] = (value ?? '').split(' ')
  if (nonce !== NONCE) return null
  if (kind === 'line' || kind === 'heading') return { kind, start: Number(a), end: Number(b) }
  if (kind === 'widget') return { kind, start: Number(a), end: Number(b), index: Number(c) }
  if (kind === 'block') return { kind, index: Number(a) }
  return null
}

/** A class or id of ours, to be written into generated HTML. */
export function own(name: string): string {
  return `${NONCE}-${name}`
}

export function stripOwn(name: string): string | null {
  return name.startsWith(`${NONCE}-`) ? name.slice(NONCE.length + 1) : null
}
