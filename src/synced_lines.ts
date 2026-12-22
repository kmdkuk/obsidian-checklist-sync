import type { Text } from '@codemirror/state'
import { type DocChange, movedLineStart, withMovedLines } from './line_positions.js'
import { fateOf, itemIdOf } from './undo_repair.js'

/** A line that sync wrote, or that is next to lines it removed. */
export interface SyncedLine {
  /** Start of the line in the current document. */
  readonly pos: number
  /** The whole line as sync wrote it. Undefined if sync only added an ID to it, or removed lines. */
  readonly written?: string
  /** The item ID that sync added to the line. */
  readonly addedId?: string
  /** What else the line was since sync changed it or the lines next to it: undo can bring it back. */
  readonly seen: readonly string[]
  /** An undo can put pieces of a line that sync removed on this one. */
  readonly isNextToRemoved: boolean
  /** Next to a removed line, what an undo adds here can also be the user's own text. */
  readonly canGetOwnText: boolean
}

/** Where a line starts in the current document. */
export interface LineStart {
  readonly pos: number
}

/** Typing adds a text per character. */
const MAX_SEEN = 200

/** The lines after an edit by the user, with those that it touched. */
export function withTouchedLines(
  known: readonly LineStart[],
  change: DocChange,
): readonly LineStart[] {
  const { doc } = change.state
  const starts = new Set(movedTouchedLines(known, change).map(({ pos }) => pos))
  // Also next to deleted lines, where a blank line can stand for the other one.
  change.changes.iterChangedRanges((_fromA, _toA, from, to) => {
    for (let { number } = doc.lineAt(from); number <= doc.lineAt(to).number; number++) {
      starts.add(doc.line(number).from)
    }
  })
  return Array.from(starts, (pos) => ({ pos }))
}

/** The lines that the user has touched, moved with a change. */
export function movedTouchedLines(
  known: readonly LineStart[],
  change: DocChange,
): readonly LineStart[] {
  const { doc } = change.startState
  return known.flatMap(({ pos }) => {
    if (doc.lineAt(pos).text !== '') {
      return withMovedLines([{ pos }], change)
    }
    // It cannot be told whether a blank line went away with a line next to it.
    return [1, -1].map((side) => ({
      pos: change.state.doc.lineAt(change.changes.mapPos(pos, side)).from,
    }))
  })
}

/**
 * The synced lines after a write by sync. `known` are those before it, moved with the change,
 * `lines` the 0-based numbers of the lines the write touched, and `touched` the lines that the
 * user has touched.
 */
export function withWrittenLines(
  known: readonly SyncedLine[],
  change: DocChange,
  { lines, touched }: { readonly lines: readonly number[]; readonly touched: readonly LineStart[] },
): readonly SyncedLine[] {
  const { doc } = change.state
  const byStart = new Map(known.map((line) => [line.pos, line]))
  const back = change.changes.invertedDesc
  const inserted = insertedLineStarts(change)
  // Lines of an earlier write can be gone after a later one.
  for (const number of lines.filter((line) => line < doc.lines)) {
    const { from: pos, text } = doc.line(number + 1)
    // Next to a removed line, one side is the old line and the other one the removed line.
    const [oldText, other] = [1, -1].map(
      (side) => change.startState.doc.lineAt(back.mapPos(pos, side)).text,
    )
    if (oldText !== undefined && oldText !== text && other !== text) {
      const line = writtenLine(byStart.get(pos), { pos, oldText, text })
      // A new line can take the place of one that sync removed.
      const isNextToRemoved =
        line.isNextToRemoved ||
        (inserted.has(pos) &&
          lineStartsAround(doc, doc.line(number + 1)).some(
            (start) => byStart.get(start)?.isNextToRemoved === true,
          ))
      byStart.set(pos, { ...line, isNextToRemoved })
    }
  }
  const starts = Array.from(lineStartsNextToRemoved(change))
  return withNeighbours(Array.from(byStart.values()), starts, touched)
}

/** The lines with those that start at `starts` marked as next to a line that sync removed. */
function withNeighbours(
  lines: readonly SyncedLine[],
  starts: readonly number[],
  touched: readonly LineStart[],
): readonly SyncedLine[] {
  const byStart = new Map(lines.map((line) => [line.pos, line]))
  for (const pos of starts) {
    const known = byStart.get(pos)
    const isTouched = touched.some((line) => line.pos === pos)
    const canGetOwnText = isTouched || known?.canGetOwnText === true
    byStart.set(pos, { pos, seen: [], ...known, isNextToRemoved: true, canGetOwnText })
  }
  return Array.from(byStart.values())
}

/**
 * The lines after an edit or undo that some of them are gone from. The lines there are now next to
 * what sync removed next to those.
 */
export function withInheritedNeighbours(
  lines: readonly SyncedLine[],
  gone: readonly SyncedLine[],
  { change, touched }: { readonly change: DocChange; readonly touched: readonly LineStart[] },
): readonly SyncedLine[] {
  const { doc } = change.state
  const starts = gone
    .filter(({ isNextToRemoved }) => isNextToRemoved)
    .flatMap(({ pos }) => {
      const at = change.changes.mapPos(pos, 1)
      return lineStartsAround(doc, { from: at, to: at })
    })
  return withNeighbours(lines, starts, touched)
}

/**
 * The lines before an undo or redo that removes some of them. Pieces of what sync removed next to
 * those can now end up on the lines around them.
 */
export function withNeighboursOfGone(
  lines: readonly SyncedLine[],
  gone: readonly SyncedLine[],
  { doc, touched }: { readonly doc: Text; readonly touched: readonly LineStart[] },
): readonly SyncedLine[] {
  const starts = gone
    .filter(({ isNextToRemoved }) => isNextToRemoved)
    .flatMap(({ pos }) => lineStartsAround(doc, doc.lineAt(pos)))
  return withNeighbours(lines, starts, touched)
}

/** The lines of `gone`, by item ID, that an edit or undo brought back. */
export function returnedLines(
  gone: ReadonlyMap<string, SyncedLine>,
  known: readonly SyncedLine[],
  { changes, state: { doc }, isRepair = false }: DocChange & { readonly isRepair?: boolean },
): readonly SyncedLine[] {
  const found = new Map<number, SyncedLine>()
  if (gone.size > 0) {
    changes.iterChangedRanges((_fromA, _toA, from, to) => {
      for (let { number } = doc.lineAt(from); number <= doc.lineAt(to).number; number++) {
        const { from: pos, to: end, text } = doc.line(number)
        const line = gone.get(itemIdOf(text) ?? '')
        // A repair only puts a line break before a line that the undo has brought back.
        const isInserted = from <= pos && (isRepair ? pos <= to : end <= to)
        if (line && isInserted && !known.some((other) => other.pos === pos)) {
          found.set(pos, { ...line, pos })
        }
      }
    })
  }
  return Array.from(found.values())
}

function writtenLine(
  known: SyncedLine | undefined,
  { pos, oldText, text }: { readonly pos: number; readonly oldText: string; readonly text: string },
): SyncedLine {
  const { isNextToRemoved = false, canGetOwnText = false } = known ?? {}
  const id = itemIdOf(text)
  if (id !== undefined && text === `${oldText} ^${id}`) {
    return { pos, addedId: id, seen: [], isNextToRemoved, canGetOwnText }
  }
  const addedId = known?.addedId
  const line = { pos, written: text, seen: [], isNextToRemoved, canGetOwnText }
  return addedId === undefined ? line : { ...line, addedId }
}

/** The lines in each place where a change added line breaks. */
function insertedLineStarts({ changes, startState, state }: DocChange): ReadonlySet<number> {
  const starts = new Set<number>()
  changes.iterChangedRanges((fromA, toA, from, to) => {
    if (breaksIn(state.doc, from, to) > breaksIn(startState.doc, fromA, toA)) {
      lineStartsAround(state.doc, { from, to }).forEach((start) => starts.add(start))
    }
  })
  return starts
}

/** The lines above and below each place where a change removed line breaks. */
function lineStartsNextToRemoved({ changes, startState, state }: DocChange): ReadonlySet<number> {
  const starts = new Set<number>()
  changes.iterChangedRanges((fromA, toA, from, to) => {
    if (breaksIn(startState.doc, fromA, toA) > breaksIn(state.doc, from, to)) {
      lineStartsAround(state.doc, { from, to }).forEach((start) => starts.add(start))
    }
  })
  return starts
}

/** The lines that a range is in, and those that it touches the line break of. */
function lineStartsAround(
  doc: Text,
  { from, to }: { readonly from: number; readonly to: number },
): readonly number[] {
  const first = doc.lineAt(Math.max(0, from - 1)).number
  const last = doc.lineAt(Math.min(doc.length, to + 1)).number
  return Array.from({ length: last - first + 1 }, (_, i) => doc.line(first + i).from)
}

/** The synced lines that are still there after an edit by the user, and those that are gone. */
export function editedSyncedLines(lines: readonly SyncedLine[], change: DocChange): KeptAndGone {
  return keptAndGone(lines, (line) => {
    const pos = movedLineStart(line.pos, change)
    const { text } = change.startState.doc.lineAt(line.pos)
    if (pos === undefined) {
      return undefined
    }
    // From now on an undo can bring back what the user wrote here.
    return change.state.doc.lineAt(pos).text === text
      ? { ...line, pos }
      : { ...withSeen(line, text), pos, canGetOwnText: true }
  })
}

/** Lines that a change kept, moved with it, and lines that it removed, as they were. */
type KeptAndGone = readonly [readonly SyncedLine[], readonly SyncedLine[]]

function keptAndGone(
  lines: readonly SyncedLine[],
  next: (line: SyncedLine) => SyncedLine | undefined,
): KeptAndGone {
  const kept: SyncedLine[] = []
  const gone: SyncedLine[] = []
  for (const line of lines) {
    const moved = next(line)
    if (moved) {
      kept.push(moved)
    } else {
      gone.push(line)
    }
  }
  return [kept, gone]
}

function withSeen(line: SyncedLine, text: string): SyncedLine {
  if (line.seen.includes(text)) {
    return line
  }
  const seen = [...line.seen, text]
  // Without all of them, a text of the user could be taken for pieces.
  return seen.length > MAX_SEEN
    ? { ...line, seen: seen.slice(1), canGetOwnText: true }
    : { ...line, seen }
}

/** The synced lines that are still there after an undo or redo, and those that are gone. */
export function undoneLines(lines: readonly SyncedLine[], change: DocChange): KeptAndGone {
  const { doc } = change.startState
  return keptAndGone(lines, (line) => {
    const { from, text } = doc.lineAt(line.pos)
    if (movedLineStart(from, change) === undefined || fateOf(from, change).isGone) {
      return undefined
    }
    // Not the start of the line it is in now: that can be another one until the repair.
    return { ...withSeen(line, text), pos: change.changes.mapPos(from, 1) }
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
