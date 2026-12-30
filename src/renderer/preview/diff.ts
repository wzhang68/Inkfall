/**
 * For each new key the index of the old item to keep, or -1. Kept items appear in the same order
 * on both sides, so nothing has to be moved.
 */
export function matchKeys(oldKeys: readonly string[], newKeys: readonly string[]): number[] {
  const result = new Array<number>(newKeys.length).fill(-1)
  let start = 0
  while (start < oldKeys.length && start < newKeys.length && oldKeys[start] === newKeys[start]) result[start] = start++
  let oldEnd = oldKeys.length
  let newEnd = newKeys.length
  while (oldEnd > start && newEnd > start && oldKeys[oldEnd - 1] === newKeys[newEnd - 1]) result[--newEnd] = --oldEnd
  if (start === oldEnd || start === newEnd) return result

  // The n-th occurrence of a key is a candidate for the n-th occurrence on the other side.
  const positions = new Map<string, number[]>()
  for (let i = oldEnd - 1; i >= start; i--) {
    const list = positions.get(oldKeys[i]!)
    if (list) list.push(i)
    else positions.set(oldKeys[i]!, [i])
  }
  const candidates: { newIndex: number; oldIndex: number }[] = []
  for (let i = start; i < newEnd; i++) {
    const oldIndex = positions.get(newKeys[i]!)?.pop()
    if (oldIndex !== undefined) candidates.push({ newIndex: i, oldIndex })
  }
  for (const i of longestIncreasing(candidates.map((candidate) => candidate.oldIndex))) {
    result[candidates[i]!.newIndex] = candidates[i]!.oldIndex
  }
  return result
}

/** Indices of a longest strictly increasing subsequence. */
function longestIncreasing(values: number[]): number[] {
  const previous = new Array<number>(values.length).fill(-1)
  /** tails[n]: index of the smallest value ending a subsequence of length n + 1 */
  const tails: number[] = []
  values.forEach((value, i) => {
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (values[tails[middle]!]! < value) low = middle + 1
      else high = middle
    }
    if (low > 0) previous[i] = tails[low - 1]!
    tails[low] = i
  })
  const sequence: number[] = []
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]!) sequence.push(i)
  return sequence.reverse()
}
