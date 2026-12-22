import type { Text } from '@codemirror/state'
import { type DocChange, movedLineStart } from './line_positions.js'
import { fateOf, itemIdOf } from './undo_repair.js'

/** A line that sync wrote, or that is next to lines it removed. */
export interface SyncedLine {
  /** Start of the line in the current document. */
  readonly pos: number
  /** The whole line as sync wrote it. Undefined if sync only added an ID to it, or removed lines. */
  readonly written?: string
  /** The item ID that sync added to the line. */
  readonly addedId?: string
  /** What undo took from the line since it was written: the user's later edits, which can return. */
  readonly undone: readonly string[]
  readonly isNextToRemoved: boolean
}

/**
 * The synced lines after a write by sync. `known` are those before it, moved with the change, and
 * `lines` the 0-based numbers of the lines the write touched.
 */
export function withWrittenLines(
  known: readonly SyncedLine[],
  change: DocChange,
  lines: readonly number[],
): readonly SyncedLine[] {
  const { doc } = change.state
  const byStart = new Map(known.map((line) => [line.pos, line]))
  const back = change.changes.invertedDesc
  // Lines of an earlier write can be gone after a later one.
  for (const number of lines.filter((line) => line < doc.lines)) {
    const { from: pos, text } = doc.line(number + 1)
    const oldText = change.startState.doc.lineAt(back.mapPos(pos, 1)).text
    if (oldText !== text) {
      byStart.set(pos, writtenLine(byStart.get(pos), { pos, oldText, text }))
    }
  }
  for (const pos of lineStartsNextToRemoved(change)) {
    const line = byStart.get(pos) ?? { pos, undone: [], isNextToRemoved: true }
    byStart.set(pos, { ...line, isNextToRemoved: true })
  }
  return Array.from(byStart.values())
}

function writtenLine(
  known: SyncedLine | undefined,
  { pos, oldText, text }: { readonly pos: number; readonly oldText: string; readonly text: string },
): SyncedLine {
  const isNextToRemoved = known?.isNextToRemoved ?? false
  const id = itemIdOf(text)
  if (id !== undefined && text === `${oldText} ^${id}`) {
    return { pos, addedId: id, undone: [], isNextToRemoved }
  }
  const addedId = known?.addedId
  return { pos, written: text, undone: [], isNextToRemoved, ...(addedId ? { addedId } : {}) }
}

/** The lines above and below each place where a change removed line breaks. */
function lineStartsNextToRemoved({ changes, startState, state }: DocChange): ReadonlySet<number> {
  const { doc } = state
  const starts = new Set<number>()
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (breaksIn(startState.doc, fromA, toA) <= breaksIn(doc, fromB, toB)) {
      return
    }
    const first = doc.lineAt(fromB)
    const last = doc.lineAt(toB)
    starts.add(first.from).add(last.from)
    if (fromB === first.from && first.number > 1) {
      starts.add(doc.line(first.number - 1).from)
    }
    if (toB === last.to && last.number < doc.lines) {
      starts.add(doc.line(last.number + 1).from)
    }
  })
  return starts
}

/** The synced lines after an undo or redo. `lines` are those before it. */
export function withUndoneLines(
  lines: readonly SyncedLine[],
  change: DocChange,
): readonly SyncedLine[] {
  const { doc } = change.startState
  return lines.flatMap((line) => {
    const { from, text } = doc.lineAt(line.pos)
    if (movedLineStart(from, change) === undefined || fateOf(from, change).isGone) {
      return []
    }
    // Not the start of the line it is in now: that can be another one until the repair.
    const pos = change.changes.mapPos(from, 1)
    const isLaterEdit =
      line.written !== undefined && text !== line.written && !line.undone.includes(text)
    return [{ ...line, pos, ...(isLaterEdit ? { undone: [...line.undone, text] } : {}) }]
  })
}

/** The synced lines after a repair, which puts them on lines of their own again. */
export function withRepairedLines(
  lines: readonly SyncedLine[],
  { changes, state }: DocChange,
): readonly SyncedLine[] {
  return lines.map((line) => ({
    ...line,
    pos: state.doc.lineAt(changes.mapPos(line.pos, 1)).from,
  }))
}

function breaksIn(doc: Text, from: number, to: number): number {
  return doc.lineAt(to).number - doc.lineAt(from).number
}
