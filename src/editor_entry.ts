import type { ViewUpdate } from '@codemirror/view'
import { withMovedLines } from './line_positions.js'
import { type LineTime, withEditedLines } from './line_times.js'
import { SYNC_ANNOTATION } from './sync_transaction.js'
import {
  type LineStart,
  type SyncedLine,
  movedTouchedLines,
  editedSyncedLines,
  returnedLines,
  withInheritedNeighbours,
  withNeighboursOfGone,
  withRepairedLines,
  withTouchedLines,
  undoneLines,
  withWrittenLines,
} from './synced_lines.js'
import { itemIdOf, type LineBeforeUndo, linesBeforeUndo, movedBeforeUndo } from './undo_repair.js'

/** The note an editor belongs to. */
export interface EditorNote {
  readonly path: string
  /** Stays the same when the note is renamed, and is another one for another note. */
  readonly file: object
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
  readonly file: object | undefined
  // Per editor, not per note: with a note open in two panes both editors get every change, and
  // positions must be moved once per document.
  readonly lineTimes: readonly LineTime[]
  /** When the user last edited the note here, in ms. Removed lines leave no other trace. */
  readonly editedAt: number | undefined
  /** The lines that the user has touched. */
  readonly touchedLines: readonly LineStart[]
  /** The lines that undo can break because of a write by sync, see undo_repair.ts. */
  readonly syncedLines: readonly SyncedLine[]
  /** Synced lines that the user deleted, by item ID: an undo can bring them back. */
  readonly goneLines: ReadonlyMap<string, SyncedLine>
  /** What to put back if an undo broke it. Empty except right after an undo or redo. */
  readonly beforeUndo: readonly LineBeforeUndo[]
}

/** An editor after an update. */
export interface EntryUpdate {
  readonly entry: EditorEntry
  readonly isUserEdit: boolean
}

/** The entry of an editor that nothing is known about yet. */
export function newEntry(note: EditorNote | undefined): EditorEntry {
  return {
    path: note?.path,
    file: note?.file,
    lineTimes: [],
    editedAt: undefined,
    touchedLines: [],
    syncedLines: [],
    goneLines: new Map(),
    beforeUndo: [],
  }
}

/** The entry after an update. `note` is what the editor shows now, `time` the current time. */
export function nextEntry(
  old: EditorEntry,
  update: EditorUpdate,
  note: EditorNote | undefined,
  time: number,
): EntryUpdate {
  if (old.file !== note?.file) {
    // The editor now shows another note, so this change is the note being loaded, not an edit.
    return { entry: newEntry(note), isUserEdit: false }
  }
  // The path can change before Obsidian reports that the note was renamed.
  const entry = { ...old, path: note?.path }
  if (!update.docChanged) {
    return { entry, isUserEdit: false }
  }
  const moved = {
    ...entry,
    lineTimes: withMovedLines(entry.lineTimes, update),
    beforeUndo: movedBeforeUndo(entry.beforeUndo, update),
  }
  const written = linesWrittenBySync(update)
  if (written) {
    return { entry: writtenEntry(moved, update, written), isUserEdit: false }
  }
  const edited = editedEntry(moved, update)
  if (!note?.isEditing) {
    return { entry: edited, isUserEdit: false }
  }
  const lineTimes = withEditedLines(moved.lineTimes, update, time)
  return { entry: { ...edited, lineTimes, editedAt: time }, isUserEdit: true }
}

/** The entry after a write by sync, or after a repair, which names no lines. */
function writtenEntry(
  entry: EditorEntry,
  update: EditorUpdate,
  lines: readonly number[],
): EditorEntry {
  const touched = movedTouchedLines(entry.touchedLines, update)
  if (lines.length === 0) {
    // What a repair puts back is not a new write.
    const repaired = withRepairedLines(entry.syncedLines, update)
    const returned = returnedLines(entry.goneLines, repaired, {
      changes: update.changes,
      startState: update.startState,
      state: update.state,
      isRepair: true,
    })
    return { ...entry, touchedLines: touched, syncedLines: [...repaired, ...returned] }
  }
  const moved = withMovedLines(entry.syncedLines, update)
  const syncedLines = withWrittenLines(moved, update, { lines, touched })
  return { ...entry, touchedLines: touched, syncedLines }
}

/** The entry after an edit that is not by sync. */
function editedEntry(entry: EditorEntry, update: EditorUpdate): EditorEntry {
  const isUndo = update.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))
  const { syncedLines: old, beforeUndo } = entry
  const { doc } = update.startState
  const touched = withTouchedLines(entry.touchedLines, update)
  const [kept, gone] = isUndo ? undoneLines(old, update) : editedSyncedLines(old, update)
  const before = withNeighboursOfGone(old, gone, { doc, touched: entry.touchedLines })
  const lines = withInheritedNeighbours(kept, gone, { change: update, touched })
  return {
    ...entry,
    touchedLines: touched,
    syncedLines: [...lines, ...returnedLines(entry.goneLines, lines, update)],
    goneLines: new Map([
      ...entry.goneLines,
      ...gone.flatMap((line) => {
        const id = itemIdOf(doc.lineAt(line.pos).text)
        return id === undefined ? [] : [[id, line] as const]
      }),
    ]),
    beforeUndo: isUndo ? [...beforeUndo, ...linesBeforeUndo(before, update)] : beforeUndo,
  }
}

/** The lines sync changed, or undefined if the update is not a write by sync. */
function linesWrittenBySync({ transactions }: EditorUpdate): readonly number[] | undefined {
  const written = transactions
    .filter((tr) => tr.docChanged)
    .map((tr) => tr.annotation(SYNC_ANNOTATION))
  return written.every((lines) => lines !== undefined) ? written.flat() : undefined
}
