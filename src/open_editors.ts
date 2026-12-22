import type { EditorState, Extension } from '@codemirror/state'
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { blockIdsIn } from './checklist_index.js'
import { type LineTime, mapLineTimes, timesByLine, withEditedLines } from './line_times.js'
import type { StateEdit } from './state_writer.js'
import { syncAnnotation, syncTransaction } from './sync_transaction.js'
import { mapLineStarts, repairEdits, type StateBeforeUndo, statesAt } from './undo_repair.js'

/** The note an editor belongs to. */
export interface EditorNote {
  readonly path: string
  /** False while the note shows in Reading view or is embedded: its editor is not used then. */
  readonly isEditing: boolean
}

/** The text of a note in an open editor, which can be newer than its file. */
export interface EditorText {
  readonly text: string
  /** When the user edited a line, in ms by 0-based line. Only lines edited in this editor. */
  readonly lineTimes: ReadonlyMap<number, number>
}

/** What is known about one editor. */
interface EditorEntry {
  readonly path: string | undefined
  // Per editor, not per note: with a note open in two panes both editors get every change, and
  // positions must be moved once per document.
  readonly lineTimes: readonly LineTime[]
  /** Starts of the lines whose state sync wrote: undo can break those, see undo_repair.ts. */
  readonly syncedLines: readonly number[]
  /** States to put back if an undo broke them. Empty except right after an undo or redo. */
  readonly beforeUndo: readonly StateBeforeUndo[]
}

/** What sync last wrote to a note. */
interface SyncWrite {
  /** The whole note after the write. */
  readonly text: string
  /** 0-based numbers of the changed lines. */
  readonly lines: readonly number[]
}

/**
 * Tracks the open editors so that sync can read and write the notes in them. What an editor shows
 * is injected so that this module does not import `obsidian`.
 */
export class OpenEditors {
  /** Register it for all editors. */
  readonly extension: Extension
  private readonly entries = new Map<EditorView, EditorEntry>()
  /** By path, until the user edits the note. */
  private readonly lastWritten = new Map<string, SyncWrite>()

  private readonly noteOf: (state: EditorState) => EditorNote | undefined
  private readonly onUserEdit: (path: string) => void

  constructor(
    noteOf: (state: EditorState) => EditorNote | undefined,
    onUserEdit: (path: string) => void,
  ) {
    this.noteOf = noteOf
    this.onUserEdit = onUserEdit
    this.extension = ViewPlugin.define((view) => {
      this.entries.set(view, newEntry(this.noteOf(view.state)?.path))
      return {
        update: (update) => this.updated(update),
        destroy: () => this.entries.delete(view),
      }
    })
  }

  /** The text of a note, or undefined if no editor has it open. */
  read(path: string): EditorText | undefined {
    const view = this.viewOf(path)
    if (!view) {
      return undefined
    }
    const { doc } = view.state
    const lineTimes = timesByLine(this.entries.get(view)?.lineTimes ?? [], doc)
    return { text: doc.toString(), lineTimes }
  }

  /** Apply edits to a note. Returns false, and does nothing, if no editor has it open. */
  write(path: string, edit: (text: string) => readonly StateEdit[]): boolean {
    // Obsidian copies the change to other panes that show the note.
    const view = this.viewOf(path)
    if (!view) {
      return false
    }
    this.dispatchEdits(view, path, edit(view.state.doc.toString()))
    return true
  }

  /** Notes in open editors whose text has any of these IDs, saved or not. */
  pathsWith(ids: ReadonlySet<string>): readonly string[] {
    return Array.from(this.entries.keys()).flatMap((view) => {
      const note = this.noteOf(view.state)
      return note?.isEditing === true &&
        Array.from(blockIdsIn(view.state.doc.toString())).some((id) => ids.has(id))
        ? [note.path]
        : []
    })
  }

  /** A note was deleted, or renamed if there is a new path. */
  noteMoved(path: string, newPath?: string): void {
    this.lastWritten.delete(path)
    for (const [view, entry] of this.entries) {
      if (entry.path === path) {
        this.entries.set(view, newEntry(newPath))
      }
    }
  }

  private dispatchEdits(view: EditorView, path: string, edits: readonly StateEdit[]): void {
    if (edits.length === 0) {
      return
    }
    const transaction = syncTransaction(view.state, edits)
    // Before the dispatch, because other panes can get the text during it.
    this.lastWritten.set(path, {
      text: transaction.newDoc.toString(),
      lines: edits.map(({ line }) => line),
    })
    view.dispatch(transaction)
  }

  private viewOf(path: string): EditorView | undefined {
    return Array.from(this.entries.keys()).find((view) => {
      const note = this.noteOf(view.state)
      return note?.isEditing === true && note.path === path
    })
  }

  private updated(update: ViewUpdate): void {
    const note = this.noteOf(update.state)
    const entry = this.entries.get(update.view)
    if (!entry || entry.path !== note?.path) {
      // The editor now shows another note, so this change is the note being loaded, not an edit.
      this.entries.set(update.view, newEntry(note?.path))
      return
    }
    if (!update.docChanged) {
      return
    }
    const { doc } = update.state
    const mapped = mapEntry(entry, update)
    if (mapped.beforeUndo.length > 0) {
      // An editor cannot be changed during an update. This runs long before the delayed sync.
      queueMicrotask(() => this.repairAfterUndo(update.view))
    }
    const written = note && this.syncWriteIn(update, note.path)
    if (written) {
      const starts = written.lines.map((line) => doc.line(line + 1).from)
      const syncedLines = Array.from(new Set([...mapped.syncedLines, ...starts]))
      this.entries.set(update.view, { ...mapped, syncedLines })
      return
    }
    if (!note?.isEditing) {
      this.entries.set(update.view, mapped)
      return
    }
    const lineTimes = withEditedLines(mapped.lineTimes, update.changes, doc, Date.now())
    this.entries.set(update.view, { ...mapped, lineTimes })
    this.lastWritten.delete(note.path)
    this.onUserEdit(note.path)
  }

  /** The write by sync that this update is, or undefined if it is anything else. */
  private syncWriteIn({ transactions, state }: ViewUpdate, path: string): SyncWrite | undefined {
    const written = this.lastWritten.get(path)
    const isAnnotated = transactions.every(
      (tr) => !tr.docChanged || tr.annotation(syncAnnotation) === true,
    )
    // Obsidian copies our writes to other panes of the note without the annotation.
    const isCopy =
      written?.text.length === state.doc.length && written.text === state.doc.toString()
    return isAnnotated || isCopy ? written : undefined
  }

  private repairAfterUndo(view: EditorView): void {
    // The editor may be closed or show another note by now; its entry is gone or new then.
    const entry = this.entries.get(view)
    if (entry?.path === undefined || entry.beforeUndo.length === 0) {
      return
    }
    this.entries.set(view, { ...entry, beforeUndo: [] })
    this.dispatchEdits(view, entry.path, repairEdits(view.state.doc, entry.beforeUndo))
  }
}

function newEntry(path: string | undefined): EditorEntry {
  return { path, lineTimes: [], syncedLines: [], beforeUndo: [] }
}

/** The entry with its positions moved to the document after the update. */
function mapEntry(entry: EditorEntry, update: ViewUpdate): EditorEntry {
  const { changes, startState, state, transactions } = update
  const isUndo = transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))
  // States still waiting for a repair come last, so that they win over the ones they broke into.
  const beforeUndo = [
    ...(isUndo ? statesAt(startState.doc, entry.syncedLines) : []),
    ...entry.beforeUndo,
  ]
  return {
    path: entry.path,
    lineTimes: mapLineTimes(entry.lineTimes, changes, state.doc),
    syncedLines: mapLineStarts(entry.syncedLines, changes, state.doc),
    beforeUndo: beforeUndo.map((line) => ({
      ...line,
      pos: state.doc.lineAt(changes.mapPos(line.pos, 1)).from,
    })),
  }
}
