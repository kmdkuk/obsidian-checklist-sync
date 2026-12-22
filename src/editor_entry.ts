import type { ViewUpdate } from '@codemirror/view'
import { withMovedLines } from './line_positions.js'
import { type LineTime, withEditedLines } from './line_times.js'
import { SYNC_ANNOTATION } from './sync_transaction.js'
import {
  type SyncedLine,
  withRepairedLines,
  withUndoneLines,
  withWrittenLines,
} from './synced_lines.js'
import { type LineBeforeUndo, linesBeforeUndo, movedBeforeUndo } from './undo_repair.js'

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

/** What is known about one editor. */
export interface EditorEntry {
  readonly path: string | undefined
  // Per editor, not per note: with a note open in two panes both editors get every change, and
  // positions must be moved once per document.
  readonly lineTimes: readonly LineTime[]
  /** When the user last edited the note here, in ms. Removed lines leave no other trace. */
  readonly editedAt: number | undefined
  /** Sync has written to the note here, also if those lines are gone by now. */
  readonly isSynced: boolean
  /** The lines that undo can break because of a write by sync, see undo_repair.ts. */
  readonly syncedLines: readonly SyncedLine[]
  /** What to put back if an undo broke it. Empty except right after an undo or redo. */
  readonly beforeUndo: readonly LineBeforeUndo[]
}

/** An editor after an update. */
export interface EntryUpdate {
  readonly entry: EditorEntry
  readonly isUserEdit: boolean
}

/** The entry of an editor that nothing is known about yet. */
export function newEntry(path: string | undefined): EditorEntry {
  return {
    path,
    lineTimes: [],
    editedAt: undefined,
    isSynced: false,
    syncedLines: [],
    beforeUndo: [],
  }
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
  const written = linesWrittenBySync(update)
  if (written) {
    // A repair names no lines: what it puts back is not a new write.
    const syncedLines =
      written.length === 0
        ? withRepairedLines(entry.syncedLines, update)
        : withWrittenLines(moved.syncedLines, update, written)
    return { entry: { ...moved, isSynced: true, syncedLines }, isUserEdit: false }
  }
  if (!note?.isEditing) {
    return { entry: moved, isUserEdit: false }
  }
  const lineTimes = withEditedLines(moved.lineTimes, update, time)
  return { entry: { ...moved, lineTimes, editedAt: time }, isUserEdit: true }
}

/** The entry with its positions moved to the document after the update. */
function movedEntry(entry: EditorEntry, update: EditorUpdate): EditorEntry {
  const isUndo = update.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))
  return {
    path: entry.path,
    lineTimes: withMovedLines(entry.lineTimes, update),
    editedAt: entry.editedAt,
    isSynced: entry.isSynced,
    syncedLines: isUndo
      ? withUndoneLines(entry.syncedLines, update)
      : withMovedLines(entry.syncedLines, update),
    beforeUndo: [
      ...movedBeforeUndo(entry.beforeUndo, update),
      ...(isUndo && entry.isSynced ? linesBeforeUndo(entry.syncedLines, update) : []),
    ],
  }
}

/** The lines sync changed, or undefined if the update is not a write by sync. */
function linesWrittenBySync({ transactions }: EditorUpdate): readonly number[] | undefined {
  const written = transactions
    .filter((tr) => tr.docChanged)
    .map((tr) => tr.annotation(SYNC_ANNOTATION))
  return written.every((lines) => lines !== undefined) ? written.flat() : undefined
}
