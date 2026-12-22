import { ChangeSet, type ChangeSpec, type Text } from '@codemirror/state'
import { isItemId } from './block_id.js'
import { ITEM_ID_AT_END } from './checklist_parser.js'
import type { DocChange } from './line_positions.js'
import { type ClassifiedLine, classifyLines } from './note_lines.js'
import type { SyncedLine } from './synced_lines.js'
import { textChanges } from './text_changes.js'

// Why this exists: sync writes are not in the undo history, so that undo never reverts them. When
// sync has replaced text that the user typed, CodeMirror moves the user's undo step past that
// write: the text the step would delete is gone, but the one it inserts still goes in. The line is
// then a mix of both (`[- ]`), or the pieces end up on the line next to it.
//
// A repair never removes an item: where it could, the text stays as the undo made it.

/** A range in the current document, `to` exclusive. */
interface Range {
  readonly from: number
  readonly to: number
}

/** What a line was just before an undo or redo. */
export interface LineBeforeUndo {
  /** Where the line is in the current document. */
  readonly range: Range
  readonly text: string
  /** The text is as sync wrote it. */
  readonly isWritten: boolean
  /** What else the line was before, so what is no mix. */
  readonly seen: readonly string[]
  /** The ID that sync added to the line. */
  readonly added?: { readonly id: string; readonly pos: number }
  /** The user had typed the line, and the undo took that back. */
  readonly isGone: boolean
  /** What sync had written into a line that is gone. */
  readonly leftovers?: readonly Range[]
  /** The undo removed a line break next to the line, and there is text on the other side. */
  readonly isJoined: boolean
  /** The undo may have left pieces of a line that sync removed here. */
  readonly isNextToRemoved: boolean
  /** What the undo put here can also be the user's own text. */
  readonly canGetOwnText: boolean
  /** The undo put a line break in the line or next to it: a line came back, not only pieces. */
  readonly hasNewBreak: boolean
  readonly hasTextAbove: boolean
  readonly hasTextBelow: boolean
}

const STATE_BRACKETS = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)(.*?)\](?=[ \t]|$)/su
const CHECKLIST_ID_LINE = /^[ \t]*\^ck-\S+[ \t]*$/
const WHOLE_LINE = /(?:[-*+]|\d[.)])[ \t]+\[.\]|\^ck-/su
const BLOCK_IDS = /\^c[ik]-[^\s^]*/g

/** What an undo did to the line that started at `pos`. */
export function fateOf(
  pos: number,
  change: DocChange,
): { readonly isGone: boolean; readonly isJoinedAbove: boolean; readonly isJoinedBelow: boolean } {
  const { from, to, text } = change.startState.doc.lineAt(pos)
  const { doc } = change.state
  const hasLostBreakAbove = isRemoved(change, from - 1)
  const hasLostBreakBelow = isRemoved(change, to)
  const start = change.changes.mapPos(from, 1)
  const end = change.changes.mapPos(to, 1)
  const isTextRemoved =
    text.trim() === '' || isRemoved(change, from + text.length - text.trimStart().length)
  return {
    // The user had typed the line, together with a line break above or below it.
    isGone: (hasLostBreakAbove || hasLostBreakBelow) && isTextRemoved,
    isJoinedAbove: hasLostBreakAbove && doc.lineAt(start).from !== start,
    isJoinedBelow: hasLostBreakBelow && doc.lineAt(end).to !== end,
  }
}

/**
 * What is needed to repair the synced lines after an undo or redo. Lines that sync has nothing to
 * do with are not among them: they stay as the undo makes them.
 */
export function linesBeforeUndo(
  synced: readonly SyncedLine[],
  change: DocChange,
): readonly LineBeforeUndo[] {
  const { doc } = change.startState
  return synced
    .filter(({ pos }) => isTouched(doc.lineAt(pos), change))
    .map((line) => lineBeforeUndo(line, change))
}

function lineBeforeUndo(line: SyncedLine, change: DocChange): LineBeforeUndo {
  const { doc } = change.startState
  const { changes } = change
  const { from, to, text, number } = doc.lineAt(line.pos)
  const { isGone, isJoinedAbove, isJoinedBelow } = fateOf(line.pos, change)
  const isWritten = line.written === text
  const hasText = (other: number): boolean =>
    other >= 1 && other <= doc.lines && doc.line(other).text.trim() !== ''
  const idPos = from + text.lastIndexOf('^')
  return {
    range: { from: changes.mapPos(from, 1), to: changes.mapPos(to, -1) },
    text,
    isWritten,
    seen: line.seen,
    isGone,
    isJoined: isGone || isJoinedAbove || isJoinedBelow,
    isNextToRemoved: line.isNextToRemoved,
    // Nothing the user writes is behind an ID.
    canGetOwnText: line.canGetOwnText && !hasIdAtEnd(text),
    hasNewBreak: hasNewBreak(change, { from, to }),
    hasTextAbove: hasText(number - 1),
    hasTextBelow: hasText(number + 1),
    ...(isWritten && isGone ? { leftovers: keptRanges(change, { from, to }) } : {}),
    ...(line.addedId !== undefined && itemIdOf(text) === line.addedId && !isRemoved(change, idPos)
      ? { added: { id: line.addedId, pos: changes.mapPos(idPos, 1) } }
      : {}),
  }
}

/** The parts of an old range that a change kept, in the new document. */
function keptRanges({ changes }: DocChange, { from, to }: Range): readonly Range[] {
  const ranges: Range[] = []
  changes.iterGaps((oldStart, newStart, length) => {
    const start = Math.max(from, oldStart)
    const end = Math.min(to, oldStart + length)
    if (start < end) {
      ranges.push({ from: newStart + start - oldStart, to: newStart + end - oldStart })
    }
  })
  return ranges
}

/** Move the lines to the document after a later change. */
export function movedBeforeUndo(
  lines: readonly LineBeforeUndo[],
  { changes }: Pick<DocChange, 'changes'>,
): readonly LineBeforeUndo[] {
  const moved = ({ from, to }: Range): Range => {
    const start = changes.mapPos(from, 1)
    return { from: start, to: Math.max(start, changes.mapPos(to, -1)) }
  }
  return lines.map((line) => ({
    ...line,
    range: moved(line.range),
    ...(line.leftovers ? { leftovers: line.leftovers.map(moved) } : {}),
    ...(line.added ? { added: { ...line.added, pos: changes.mapPos(line.added.pos, 1) } } : {}),
  }))
}

/** One way to repair a line: the changes to the document it is given, if any. */
type Repair = (doc: Text, line: LineBeforeUndo) => readonly ChangeSpec[]

/** The changes that repair what an undo or redo broke. */
export function repairChanges(doc: Text, before: readonly LineBeforeUndo[]): ChangeSet {
  // Each step needs what the ones before it cleaned up.
  const steps: readonly Repair[] = [
    withoutLeftovers,
    // First, so that the line they are on now has only its own.
    (current, line) => (line.isGone ? withIdInPlace(current, line) : []),
    withIdInPlace,
    withoutNewBreaks,
    withLineBreaks,
    withWrittenText,
    withoutPieces,
  ]
  let changes = ChangeSet.empty(doc.length)
  for (const repair of steps) {
    for (const i of before.keys()) {
      const line = movedBeforeUndo(before.slice(i, i + 1), { changes })[0]
      const current = changes.apply(doc)
      if (line && !isAsSeen(current, line)) {
        changes = changes.compose(ChangeSet.of([...repair(current, line)], current.length))
      }
    }
  }
  return changes
}

/** True if the line reads as the user had it before, so that it needs no repair. */
function isAsSeen(doc: Text, { range, seen, isGone }: LineBeforeUndo): boolean {
  return !isGone && seen.includes(doc.lineAt(range.from).text)
}

/** Removes what sync had written into a line that the undo removed. */
function withoutLeftovers(_doc: Text, { leftovers = [] }: LineBeforeUndo): readonly ChangeSpec[] {
  return leftovers.filter(({ from, to }) => from < to)
}

/** True if the line is the same as before, with nothing else on it. */
function isWholeLine(doc: Text, { range, text, isGone }: LineBeforeUndo): boolean {
  const line = doc.lineAt(range.from)
  return !isGone && line.text === text && line.from === range.from
}

/** What else is on the line, if the line itself did not change. */
function piecesAround(doc: Text, { range, text, isGone }: LineBeforeUndo): readonly Range[] {
  // By position, not by text: the line can look like the start of another one.
  if (isGone || doc.sliceString(range.from, range.to) !== text) {
    return []
  }
  const line = doc.lineAt(range.from)
  return [
    { from: line.from, to: range.from },
    { from: range.to, to: line.to },
  ].filter(({ from, to }) => from < to)
}

/**
 * Puts an ID that sync added back at the end of its line, or removes it if it is no longer on the
 * line that got it. The line it was on then gets a new ID if it needs one.
 */
function withIdInPlace(doc: Text, line: LineBeforeUndo): readonly ChangeSpec[] {
  const { added, isJoined } = line
  // Next to another whole line, the ID is where it belongs: `withLineBreaks` separates them.
  const isNextToLine = piecesAround(doc, line).some(({ from, to }) =>
    isListLine(doc.sliceString(from, to)),
  )
  if (!added || isWholeLine(doc, line) || isNextToLine) {
    return []
  }
  const { from, to, text } = doc.lineAt(added.pos)
  const token = `^${added.id}`
  // By position, as another line can have the same ID.
  if (doc.sliceString(added.pos, added.pos + token.length) !== token) {
    return []
  }
  const end = added.pos - from + token.length
  const start = text.slice(0, added.pos - from).replace(/ $/, '').length
  const rest = text.slice(0, start) + text.slice(end)
  const isOnItsLine = !isJoined && blockIdsOf(rest).length === 0 && taskOf(rest) !== undefined
  if (isOnItsLine && itemIdOf(text) === added.id) {
    return []
  }
  const removal = { from: from + start, to: from + end }
  // The ID moves by itself, because replacing the text behind it would take that from the redo step.
  return isOnItsLine ? [removal, { from: to, insert: ` ${token}` }] : [removal]
}

/** Removes line breaks that an undo put inside a line, where the user never had them. */
function withoutNewBreaks(
  doc: Text,
  { range, text, isWritten, seen }: LineBeforeUndo,
): readonly ChangeSpec[] {
  const now = doc.sliceString(range.from, range.to)
  const isOnlySpaceNew = now.replace(/\s/g, '') === text.replace(/\s/g, '')
  return isWritten && now.includes('\n') && isOnlySpaceNew && !seen.includes(firstLine(now))
    ? [{ ...range, insert: text }]
    : []
}

/** Separates a whole line from another one that the undo put on the same line. */
function withLineBreaks(doc: Text, before: LineBeforeUndo): readonly ChangeSpec[] {
  const { range, text, isNextToRemoved } = before
  const canBeSplit = itemIdOf(text) !== undefined || (isNextToRemoved && text.trim() !== '')
  if (!canBeSplit || doc.sliceString(range.from, range.to) !== text) {
    return []
  }
  const line = doc.lineAt(range.from)
  const isOtherLine = (piece: string): boolean =>
    isListLine(piece) ||
    (isNextToRemoved && !before.canGetOwnText && before.hasNewBreak && piece.trim() !== '')
  const isBrokenAbove = isOtherLine(doc.sliceString(line.from, range.from))
  const isBrokenBelow = isOtherLine(doc.sliceString(range.to, line.to))
  // The line break that is missing here can be on the other side, as a blank line.
  const canBeAbove = before.hasNewBreak ? isBrokenAbove : isBrokenBelow
  const canBeBelow = before.hasNewBreak ? isBrokenBelow : isBrokenAbove
  const above = canBeAbove && before.hasTextAbove ? blankLine(doc, line.number - 1) : undefined
  const below = canBeBelow && before.hasTextBelow ? blankLine(doc, line.number + 1) : undefined
  return [
    ...(above ? [{ from: above.from, to: line.from }] : []),
    ...(isBrokenAbove ? [{ from: range.from, insert: '\n' }] : []),
    ...(isBrokenBelow ? [{ from: range.to, insert: '\n' }] : []),
    ...(below ? [{ from: line.to, to: below.to }] : []),
  ]
}

function blankLine(doc: Text, number: number): Range | undefined {
  if (number < 1 || number > doc.lines) {
    return undefined
  }
  const line = doc.line(number)
  return line.text.trim() === '' ? line : undefined
}

/** Puts back what sync wrote, or at least the state, if the undo made a mix of a line. */
function withWrittenText(
  doc: Text,
  { range, text: old, isWritten, seen, isGone, isJoined }: LineBeforeUndo,
): readonly ChangeSpec[] {
  const line = doc.lineAt(range.from)
  if (isGone || range.to > line.to) {
    return []
  }
  // What the undo joined to the line stays: the next step decides about it.
  const from = isJoined ? range.from : line.from
  const text = doc.sliceString(from, isJoined ? range.to : line.to)
  if (text === old || seen.includes(text)) {
    return []
  }
  const repaired =
    (isWritten && isSameItem(text, old) ? old : undefined) ?? withValidState(text, old)
  return repaired === undefined ? [] : lineChanges(from, text, repaired)
}

/** True if a mix of a line has no ID of another item. */
function isSameItem(text: string, old: string): boolean {
  // The undo can also have brought back the ID of this one, or added characters right after it.
  const [id = ''] = blockIdsOf(old)
  return blockIdsOf(text).every((other) => id !== '' && other.startsWith(id))
}

/** The line with its old state, if its brackets no longer hold exactly one character. */
function withValidState(text: string, old: string): string | undefined {
  const [, prefix, content] = STATE_BRACKETS.exec(text) ?? []
  const state = taskOf(old)?.state
  const id = itemIdOf(old)
  if (
    prefix === undefined ||
    content === undefined ||
    state === undefined ||
    id === undefined ||
    itemIdOf(text) !== id
  ) {
    return undefined
  }
  const { length } = Array.from(content)
  // A longer match with a bracket in it is the text of the line, such as `[a](link) [b]`.
  return length === 1 || (length > 2 && content.includes(']'))
    ? undefined
    : prefix + state + text.slice(prefix.length + content.length)
}

/** Removes what the undo put before or after a line that is whole otherwise, if that broke it. */
function withoutPieces(doc: Text, line: LineBeforeUndo): readonly ChangeSpec[] {
  const { text } = doc.lineAt(line.range.from)
  const pieces = piecesAround(doc, line)
  if (!line.isNextToRemoved || line.canGetOwnText || line.hasNewBreak) {
    return []
  }
  // An ID can be left without its item, but a whole task or another checklist ID must stay.
  const isPiece = ({ from, to }: Range): boolean => !WHOLE_LINE.test(doc.sliceString(from, to))
  if (pieces.length > 0) {
    return pieces.every(isPiece) && isBroken(text, line.text) ? pieces : []
  }
  // If the undo also changed the text of the item, what is behind its ID is still no part of it.
  const { from, to } = line.range
  const behind = { from: to, to: doc.lineAt(from).to }
  const id = itemIdOf(line.text)
  const hasPieceBehind =
    !line.isGone &&
    id !== undefined &&
    itemIdOf(doc.sliceString(from, to)) === id &&
    behind.from < behind.to
  return hasPieceBehind && isPiece(behind) ? [behind] : []
}

function isBroken(text: string, old: string): boolean {
  if (!hasIdAtEnd(old)) {
    // The user has never edited the line, so nothing on it is theirs.
    return true
  }
  if (CHECKLIST_ID_LINE.test(old)) {
    return !CHECKLIST_ID_LINE.test(text)
  }
  const id = itemIdOf(old)
  return (
    taskOf(old) !== undefined &&
    // Nothing belongs behind an ID, not even the space that is valid there.
    (taskOf(text) === undefined || itemIdOf(text) !== id || text.startsWith(old))
  )
}

function lineChanges(start: number, old: string, text: string): readonly ChangeSpec[] {
  return textChanges(old, text).map(({ from, to, insert }) => ({
    from: start + from,
    to: start + to,
    insert,
  }))
}

function firstLine(text: string): string {
  return text.split('\n', 1)[0] ?? ''
}

/** True for a list line with more than its marker, which can also be a piece of a state. */
function isListLine(text: string): boolean {
  const kind = classifyLines([text])[0]?.kind
  return (kind === 'task' || kind === 'list-item') && /\S\s+\S/.test(text)
}

/** True if a change is in the range or right next to it. */
function isTouched({ from, to }: Range, { changes }: DocChange): boolean {
  return changes.touchesRange(Math.max(0, from - 1), Math.min(changes.length, to + 1)) !== false
}

/** True if a change inserted a line break in the range or right next to it. */
function hasNewBreak({ changes, state: { doc } }: DocChange, { from, to }: Range): boolean {
  let isFound = false
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    isFound ||= fromA <= to && toA >= from && doc.lineAt(fromB).number < doc.lineAt(toB).number
  })
  return isFound
}

/** True if a change removed the character at this position. */
function isRemoved({ changes }: DocChange, pos: number): boolean {
  let isFound = false
  changes.iterChangedRanges((fromA, toA) => {
    isFound ||= fromA <= pos && toA > pos
  })
  return isFound
}

function taskOf(text: string): Extract<ClassifiedLine, { kind: 'task' }> | undefined {
  const [line] = classifyLines([text])
  return line?.kind === 'task' ? line : undefined
}

function blockIdsOf(text: string): readonly string[] {
  return text.match(BLOCK_IDS) ?? []
}

/** True if the line ends with an item ID or is a checklist ID line. */
export function hasIdAtEnd(line: string): boolean {
  return itemIdOf(line) !== undefined || CHECKLIST_ID_LINE.test(line)
}

/** The item ID at the end of a line. */
export function itemIdOf(line: string): string | undefined {
  const id = ITEM_ID_AT_END.exec(line)?.[1]
  return id !== undefined && isItemId(id) ? id : undefined
}
