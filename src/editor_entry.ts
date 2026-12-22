import type { ViewUpdate } from '@codemirror/view'
import { withMovedLines } from './line_positions.js'
import { type LineTime, withEditedLines } from './line_times.js'
import { SYNC_ANNOTATION } from './sync_transaction.js'
import { type StateBeforeUndo, type SyncedLine, statesAt, syncedLinesAt } from './undo_repair.js'

/** The note an editor belongs to. */
export interface EditorNote {
  readonly path: string
  /** False while the note shows in Reading view or is embedded: its editor is not used then. */
  readonly isEditing: boolean
}

/** The part of a `ViewUpdate` that is used here. */
export type EditorUpdate = Pick<
  ViewUpdate,
  'changes' | 'docChanged' | 'startState' | 'state' | 'transactions'
>

/** A write by sync in one pane that Obsidian is about to copy to another pane. */
export interface ExpectedCopy {
  /** The whole note after the write. */
  readonly text: string
  /** 0-based numbers of the changed lines. */
  readonly lines: readonly number[]
}

/** What is known about one editor. */
export interface EditorEntry {
  readonly path: string | undefined
  // Per editor, not per note: with a note open in two panes both editors get every change, and
  // positions must be moved once per document.
  readonly lineTimes: readonly LineTime[]
  /** The lines whose state sync wrote: undo can break those, see undo_repair.ts. */
  readonly syncedLines: readonly SyncedLine[]
  /** States to put back if an undo broke them. Empty except right after an undo or redo. */
  readonly beforeUndo: readonly StateBeforeUndo[]
  /** Only until the next change of the document, whatever that is. */
  readonly expectedCopy: ExpectedCopy | undefined
}

/** An editor after an update. */
export interface EntryUpdate {
  readonly entry: EditorEntry
  readonly isUserEdit: boolean
}

/** The entry of an editor that nothing is known about yet. */
export function newEntry(path: string | undefined): EditorEntry {
  return { path, lineTimes: [], syncedLines: [], beforeUndo: [], expectedCopy: undefined }
}

/** The entry after an update. `note` is what the editor shows now, `time` the current time. */
export function nextEntry(
  entry: EditorEntry,
  update: EditorUpdate,
  note: EditorNote | undefined,
  time: number,
): EntryUpdate {
  if (entry.path !== note?.path) {
    // The editor now shows another note, so this change is the note being loaded, not an edit.
    return { entry: newEntry(note?.path), isUserEdit: false }
  }
  if (!update.docChanged) {
    return { entry, isUserEdit: false }
  }
  const moved = movedEntry(entry, update)
  const written = linesWrittenBySync(entry, update)
  if (written) {
    const added = syncedLinesAt(update.state.doc, written)
    const starts = new Set(added.map(({ pos }) => pos))
    const kept = moved.syncedLines.filter(({ pos }) => !starts.has(pos))
    return { entry: { ...moved, syncedLines: [...kept, ...added] }, isUserEdit: false }
  }
  if (!note?.isEditing) {
    return { entry: moved, isUserEdit: false }
  }
  const lineTimes = withEditedLines(moved.lineTimes, update, time)
  return { entry: { ...moved, lineTimes }, isUserEdit: true }
}

/** The entry with its positions moved to the document after the update. */
function movedEntry(entry: EditorEntry, update: EditorUpdate): EditorEntry {
  const isUndo = update.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))
  // States still waiting for a repair come last, so that they win over the ones they broke into.
  const beforeUndo = [
    ...(isUndo ? statesAt(update.startState.doc, entry.syncedLines) : []),
    ...entry.beforeUndo,
  ]
  return {
    path: entry.path,
    lineTimes: withMovedLines(entry.lineTimes, update),
    syncedLines: withMovedLines(entry.syncedLines, update),
    beforeUndo: withMovedLines(beforeUndo, update),
    expectedCopy: undefined,
  }
}

/** The lines sync changed, or undefined if the update is not a write by sync. */
function linesWrittenBySync(
  { expectedCopy }: EditorEntry,
  { transactions, state }: EditorUpdate,
): readonly number[] | undefined {
  const written = transactions
    .filter((tr) => tr.docChanged)
    .map((tr) => tr.annotation(SYNC_ANNOTATION))
  if (written.every((lines) => lines !== undefined)) {
    return written.flat()
  }
  return expectedCopy?.text.length === state.doc.length &&
    expectedCopy.text === state.doc.toString()
    ? expectedCopy.lines
    : undefined
}
