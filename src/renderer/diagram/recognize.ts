import type { Point, Shape } from './model'

export type Stroke = { kind: 'shape'; shape: Shape; center: Point } | { kind: 'line' } | null

const MIN_SIZE = 24

/**
 * Tells what a freehand stroke was meant to be. Closed outlines differ in how much of their bounding
 * box they fill: a rectangle nearly all, an ellipse about 79 %, a diamond half.
 */
export function recognize(points: Point[]): Stroke {
  if (points.length < 2) return null
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const w = Math.max(...xs) - left
  const h = Math.max(...ys) - top
  if (Math.max(w, h) < MIN_SIZE) return null

  const first = points[0]
  const last = points[points.length - 1]
  const gap = Math.hypot(last.x - first.x, last.y - first.y)
  if (gap > 0.35 * Math.hypot(w, h) || Math.min(w, h) < MIN_SIZE) return { kind: 'line' }

  let area = 0
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    area += p.x * q.y - q.x * p.y
  })
  const fill = Math.abs(area) / 2 / (w * h)
  const center = { x: left + w / 2, y: top + h / 2 }
  if (fill > 0.86) return { kind: 'shape', shape: 'rect', center }
  if (fill < 0.65) return { kind: 'shape', shape: 'diamond', center }
  return { kind: 'shape', shape: Math.max(w, h) / Math.min(w, h) < 1.4 ? 'circle' : 'stadium', center }
}
