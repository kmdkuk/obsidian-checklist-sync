/** Pseudo-random choices that a seed repeats, for tests. */
export interface SeededRandom {
  /** An integer from 0 up to, but not including, `limit`. */
  below(limit: number): number
  /** An element of a list that is not empty. */
  pick<T>(list: readonly T[]): T
}

/** The mulberry32 generator. */
export function seededRandom(seed: number): SeededRandom {
  let state = seed
  const below = (limit: number): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * limit)
  }
  return {
    below,
    pick<T>(list: readonly T[]): T {
      const [picked] = list.slice(below(list.length))
      if (picked === undefined) {
        throw new Error('Cannot pick from an empty list')
      }
      return picked
    },
  }
}
