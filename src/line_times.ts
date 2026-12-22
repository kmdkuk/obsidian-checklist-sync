import type { ChangeSet, Text } from '@codemirror/state'

/** When the user last edited a line. */
export interface LineTime {
  /** Start of the line in the document. */
  readonly pos: number
  /** In ms. */
  readonly time: number
}

/** Move the entries with a document change. `doc` is the document after the change. */
export function mapLineTimes(
  times: readonly LineTime[],
  changes: ChangeSet,
  doc: Text,
): readonly LineTime[] {
  // Side 1: text inserted at the start of a line pushes the line, and its entry, down.
  return times.map(({ pos, time }) => ({ pos: doc.lineAt(changes.mapPos(pos, 1)).from, time }))
}

/** Set the time of every line that a change touched. `doc` is the document after the change. */
export function withEditedLines(
  times: readonly LineTime[],
  changes: ChangeSet,
  doc: Text,
  time: number,
): readonly LineTime[] {
  const byStart = new Map(times.map((entry) => [entry.pos, entry]))
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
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
