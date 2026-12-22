import { compareCodePoints } from './checklist_index.js'

/** The check state of one occurrence (list item or mirror) of an item. */
export interface StateOccurrence {
  readonly path: string
  /** 0-based task line. */
  readonly line: number
  readonly state: string
  /** When it was last edited, in ms: the time of the line if known, else of the note. */
  readonly time: number
  /**
   * The state is not a change: an earlier sync left it there because it could not use or write the
   * line (see behind.ts).
   */
  readonly isBehind?: boolean
}

/** The state every occurrence of an item gets. */
export interface MergedState<T extends StateOccurrence = StateOccurrence> {
  readonly state: string
  /** The occurrence the state comes from. If nothing changed, one of the occurrences. */
  readonly winner: T
  /**
   * The note where another occurrence was changed differently at the same time, so that the choice
   * is a guess the user should know about.
   */
  readonly ambiguousIn?: string
}

/**
 * Merge the states of all occurrences of one item against the base (ADR 0002, "Conflicts").
 * Changed occurrences win over unchanged ones; among them the newest wins, then the path that
 * sorts first, then the higher line. If nothing changed, the base state stays, also over
 * occurrences that are behind. Without a base every occurrence counts as changed. Returns undefined
 * if there are no occurrences.
 */
export function mergeState<T extends StateOccurrence>(
  base: string | undefined,
  occurrences: readonly T[],
): MergedState<T> | undefined {
  const changed = occurrences.filter(
    ({ state, isBehind }) => base === undefined || (state !== base && isBehind !== true),
  )
  const [winner] = [...(changed.length > 0 ? changed : occurrences)].sort(byPriority)
  if (!winner) {
    return undefined
  }
  if (changed.length === 0 && base !== undefined) {
    return { state: base, winner }
  }
  const { path, state, time } = winner
  const isAmbiguous = changed.some(
    (other) => other.path === path && other.time === time && other.state !== state,
  )
  return { state, winner, ...(isAmbiguous ? { ambiguousIn: path } : {}) }
}

function byPriority(a: StateOccurrence, b: StateOccurrence): number {
  return b.time - a.time || compareCodePoints(a.path, b.path) || a.line - b.line
}
