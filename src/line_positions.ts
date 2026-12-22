import type { Transaction } from '@codemirror/state'

/** A document change with the documents before and after it, such as a transaction. */
export type DocChange = Pick<Transaction, 'changes' | 'startState' | 'state'>

/**
 * Where the line that starts at `pos` starts after the change. Undefined if the line was deleted or
 * replaced together with a line break next to it: what is known about it must not pass to another
 * line.
 */
export function movedLineStart(pos: number, change: DocChange): number | undefined {
  const { from, to } = change.startState.doc.lineAt(pos)
  const coveringRanges: number[] = []
  change.changes.iterChangedRanges((fromA, toA) => {
    if (fromA <= from && toA >= to && (fromA < from || toA > to)) {
      coveringRanges.push(fromA)
    }
  })
  if (coveringRanges.length > 0) {
    return undefined
  }
  // Side 1: text inserted at the start of a line pushes the line down.
  return change.state.doc.lineAt(change.changes.mapPos(from, 1)).from
}

/** Move entries with their lines, and drop those whose line is gone. */
export function withMovedLines<T extends { readonly pos: number }>(
  entries: readonly T[],
  change: DocChange,
): readonly T[] {
  return entries.flatMap((entry) => {
    const pos = movedLineStart(entry.pos, change)
    return pos === undefined ? [] : [{ ...entry, pos }]
  })
}
