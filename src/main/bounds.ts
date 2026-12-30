export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowState {
  bounds: Rect | null
  maximized: boolean
}

export const DEFAULT_SIZE = { width: 1200, height: 800 }
export const MIN_SIZE = { width: 560, height: 400 }
const TITLE_BAR_HEIGHT = 44

export function validateWindowState(raw: unknown): WindowState {
  const state = (raw ?? {}) as Partial<WindowState>
  const b = state.bounds as Partial<Rect> | null | undefined
  const valid = b && [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n))
  return { bounds: valid ? (b as Rect) : null, maximized: state.maximized === true }
}

/** Saved bounds if the title bar can still be grabbed on some display, otherwise a centred default. */
export function restoreBounds(saved: Rect | null, workAreas: Rect[]): Partial<Rect> & typeof DEFAULT_SIZE {
  for (const area of saved ? workAreas : []) {
    const { x, y } = saved!
    const visible = Math.min(x + saved!.width, area.x + area.width) - Math.max(x, area.x)
    if (visible >= 120 && y >= area.y && y + TITLE_BAR_HEIGHT <= area.y + area.height) {
      return {
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(Math.max(MIN_SIZE.width, Math.min(saved!.width, area.width))),
        height: Math.round(Math.max(MIN_SIZE.height, Math.min(saved!.height, area.height)))
      }
    }
  }
  return DEFAULT_SIZE
}
