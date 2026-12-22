import type { Text } from '@codemirror/state'
import type { DocChange } from './line_positions.js'

/** When the user last edited a line. */
export interface LineTime {
  /** Start of the line in the document. */
  readonly pos: number
  /** In ms. */
  readonly time: number
}

/**
 * Set the time of every line that a change touched. The entries must have moved with the change
 * already. Lines next to deleted whole lines are not touched.
 */
export function withEditedLines(
  times: readonly LineTime[],
  { changes, startState, state }: DocChange,
  time: number,
): readonly LineTime[] {
  const { doc } = state
  const byStart = new Map(times.map((entry) => [entry.pos, entry]))
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (fromB === toB && isWholeLines(startState.doc, fromA, toA)) {
      return
    }
    const last = doc.lineAt(toB).number
    for (let number = doc.lineAt(fromB).number; number <= last; number++) {
      const pos = doc.line(number).from
      byStart.set(pos, { pos, time })
    }
  })
  return Array.from(byStart.values())
}

/** Times by 0-based line number. The newest wins if several entries ended up on one line. */
export function timesByLine(times: readonly LineTime[], doc: Text): ReadonlyMap<number, number> {
  const byLine = new Map<number, number>()
  for (const { pos, time } of times) {
    const line = doc.lineAt(pos).number - 1
    byLine.set(line, Math.max(time, byLine.get(line) ?? time))
  }
  return byLine
}

/** True if a range covers lines with the line break after, or before, each of them. */
function isWholeLines(doc: Text, from: number, to: number): boolean {
  const first = doc.lineAt(from)
  const last = doc.lineAt(to)
  return (
    first.number < last.number &&
    ((from === first.from && to === last.from) || (from === first.to && to === last.to))
  )
}
