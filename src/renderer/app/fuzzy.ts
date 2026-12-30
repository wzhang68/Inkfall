export interface FuzzyMatch {
  score: number
  /** matched character positions in the text */
  positions: number[]
}

/** Subsequence match favouring consecutive characters, word starts and short texts. Null = no match. */
export function fuzzy(query: string, text: string): FuzzyMatch | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return { score: 0, positions: [] }
  const t = text.toLowerCase()
  const whole = t.lastIndexOf(q)
  if (whole >= 0) {
    const boundary = whole === 0 || /[\s/_\-.]/.test(t[whole - 1])
    return {
      score: 1000 + (boundary ? 100 : 0) - text.length * 0.1,
      positions: Array.from(q, (_, i) => whole + i)
    }
  }
  const positions: number[] = []
  let score = 0
  let from = 0
  for (const ch of q) {
    const i = t.indexOf(ch, from)
    if (i < 0) return null
    if (i === from && positions.length) score += 8
    if (i === 0 || /[\s/_\-.]/.test(t[i - 1])) score += 5
    positions.push(i)
    from = i + ch.length
  }
  return { score: score - text.length * 0.1, positions }
}
