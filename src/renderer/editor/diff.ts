export interface Change {
  from: number
  to: number
  insert: string
}

const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** Shrinks a replacement to the part that really differs, without splitting surrogate pairs. */
function trim(before: string, after: string, offset: number): Change | null {
  const max = Math.min(before.length, after.length)
  let start = 0
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++
  if (start === before.length && start === after.length) return null
  if (start > 0 && (isLowSurrogate(before.charCodeAt(start)) || isLowSurrogate(after.charCodeAt(start)))) start--
  let end = 0
  while (end < max - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--
  return { from: offset + start, to: offset + before.length - end, insert: after.slice(start, after.length - end) }
}

const splitLines = (text: string): string[] => text.split(/(?<=\n)/)

const MAX_EDITS = 400

/** Pairs of equal lines (Myers' algorithm), or null when the texts are too different to be worth it. */
function matchLines(a: string[], b: string[]): [number, number][] | null {
  const trace: Int32Array[] = []
  const size = MAX_EDITS + 1
  let v = new Int32Array(2 * size + 1)
  for (let d = 0; d < MAX_EDITS; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[size + k - 1] < v[size + k + 1])
      let x = down ? v[size + k + 1] : v[size + k - 1] + 1
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++
        y++
      }
      v[size + k] = x
      if (x >= a.length && y >= b.length) return backtrack(trace, a.length, b.length, d, size)
    }
  }
  return null
}

function backtrack(trace: Int32Array[], endX: number, endY: number, edits: number, size: number): [number, number][] {
  const pairs: [number, number][] = []
  let x = endX
  let y = endY
  for (let d = edits; d >= 0; d--) {
    const v = trace[d]
    const k = x - y
    const down = k === -d || (k !== d && v[size + k - 1] < v[size + k + 1])
    const prevK = down ? k + 1 : k - 1
    const prevX = d === 0 ? 0 : v[size + prevK]
    const prevY = d === 0 ? 0 : prevX - prevK
    while (x > prevX && y > prevY) pairs.push([--x, --y])
    x = prevX
    y = prevY
  }
  return pairs.reverse()
}

/** Small, separate changes, so that a cursor between two edits stays where it was. */
export function diffText(before: string, after: string): Change[] {
  const outer = trim(before, after, 0)
  if (!outer) return []
  // Widen to whole lines, otherwise the first and last changed line cannot match anything.
  const from = outer.from === 0 ? 0 : before.lastIndexOf('\n', outer.from - 1) + 1
  const lineEnd = before.indexOf('\n', outer.to)
  const to = lineEnd < 0 ? before.length : lineEnd + 1
  const a = splitLines(before.slice(from, to))
  const b = splitLines(after.slice(from, after.length - (before.length - to)))
  const pairs = matchLines(a, b)
  if (!pairs) return [outer]

  const changes: Change[] = []
  let [i, j, offset] = [0, 0, from]
  for (const [nextI, nextJ] of [...pairs, [a.length, b.length] as const]) {
    if (nextI > i || nextJ > j) {
      const old = a.slice(i, nextI).join('')
      const change = trim(old, b.slice(j, nextJ).join(''), offset)
      if (change) changes.push(change)
      offset += old.length
    }
    if (nextI < a.length) offset += a[nextI].length
    i = nextI + 1
    j = nextJ + 1
  }
  return changes
}
