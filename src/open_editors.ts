import type { EditorState, Extension, Transaction } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import { blockIdsIn } from './checklist_index.js'
import {
  type EditorEntry,
  type EditorNote,
  type EditorUpdate,
  newEntry,
  nextEntry,
} from './editor_entry.js'
import { timesByLine } from './line_times.js'
import { repairTransaction, syncTextTransaction } from './sync_transaction.js'
import { repairChanges } from './undo_repair.js'

/** The text of a note in an open editor, which can be newer than its file. */
export interface EditorText {
  readonly text: string
  /** When the user edited a line, in ms by 0-based line. Only lines edited in this editor. */
  readonly lineTimes: ReadonlyMap<number, number>
  /** When the user last edited the note in this editor, in ms. */
  readonly editedAt: number | undefined
}

/** The part of an `EditorView` that is used here. Tests replace it, because a view needs a DOM. */
export interface EditorHandle {
  readonly state: EditorState
  dispatch(transaction: Transaction): void
}

/**
 * Tracks the open editors so that sync can read and write the notes in them. What an editor shows
 * is injected so that this module does not import `obsidian`.
 */
export class OpenEditors {
  /** Register it for all editors. */
  readonly extension: Extension
  private readonly entries = new Map<EditorHandle, EditorEntry>()

  private readonly noteOf: (state: EditorState) => EditorNote | undefined
  private readonly onUserEdit: (path: string) => void

  constructor(
    noteOf: (state: EditorState) => EditorNote | undefined,
    onUserEdit: (path: string) => void,
  ) {
    this.noteOf = noteOf
    this.onUserEdit = onUserEdit
    this.extension = ViewPlugin.define((view) => {
      this.opened(view)
      return {
        update: (update) => this.updated(view, update),
        destroy: () => this.closed(view),
      }
    })
  }

  /** An editor was created. */
  opened(view: EditorHandle): void {
    this.entries.set(view, newEntry(this.noteOf(view.state)))
  }

  /** An editor was closed. */
  closed(view: EditorHandle): void {
    this.entries.delete(view)
  }

  /** The text of a note, or undefined if no editor has it open. */
  read(path: string): EditorText | undefined {
    const [view] = this.viewsOf(path)
    if (!view) {
      return undefined
    }
    const { doc } = view.state
    const entry = this.entries.get(view)
    const lineTimes = timesByLine(entry?.lineTimes ?? [], doc)
    return { text: doc.toString(), lineTimes, editedAt: entry?.editedAt }
  }

  /**
   * Replace the text of a note, in every pane that has it open for editing. Returns false, and does
   * nothing, if no editor has it open. If `edit` throws for the text of any pane, no pane is
   * written.
   *
   * With only one pane written, Obsidian copies the change to the others about 10 ms later as an
   * ordinary change, so undo there would revert the sync. It copies nothing to a pane that has the
   * text already.
   */
  write(path: string, edit: (text: string) => string): boolean {
    const views = this.viewsOf(path)
    // Panes differ for the moment that Obsidian needs to copy an edit.
    const writes = views.map((view) => {
      const { doc } = view.state
      return { view, doc, text: edit(doc.toString()) }
    })
    for (const { view, doc, text } of writes) {
      // The write to another pane may have changed this one.
      if (view.state.doc.eq(doc)) {
        dispatchSync(view, syncTextTransaction(view.state, text))
      }
    }
    return views.length > 0
  }

  /** Every `ck-` and `ci-` ID in the open editors, saved or not. */
  usedIds(): ReadonlySet<string> {
    return new Set(
      Array.from(this.entries.keys()).flatMap((view) =>
        this.noteOf(view.state)?.isEditing === true
          ? Array.from(blockIdsIn(view.state.doc.toString()))
          : [],
      ),
    )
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
    for (const [view, entry] of this.entries) {
      if (entry.path === path) {
        const isDeleted = newPath === undefined
        this.entries.set(view, isDeleted ? newEntry(undefined) : { ...entry, path: newPath })
      }
    }
  }

  /** The editors that have the note open for editing. */
  private viewsOf(path: string): readonly EditorHandle[] {
    return Array.from(this.entries.keys()).filter((view) => {
      const note = this.noteOf(view.state)
      return note?.isEditing === true && note.path === path
    })
  }

  /** The state of an editor changed. */
  updated(view: EditorHandle, update: EditorUpdate): void {
    const note = this.noteOf(update.state)
    const old = this.entries.get(view) ?? newEntry(undefined)
    const { entry, isUserEdit } = nextEntry(old, update, note, Date.now())
    this.entries.set(view, entry)
    if (update.docChanged && entry.beforeUndo.length > 0) {
      // An editor cannot be changed during an update. This runs long before the delayed sync.
      queueMicrotask(() => this.repairAfterUndo(view))
    }
    if (isUserEdit && entry.path !== undefined) {
      this.onUserEdit(entry.path)
    }
  }

  private repairAfterUndo(view: EditorHandle): void {
    // The editor may be closed or show another note by now; its entry is gone or new then.
    const entry = this.entries.get(view)
    if (!entry || entry.beforeUndo.length === 0) {
      return
    }
    this.entries.set(view, { ...entry, beforeUndo: [] })
    const changes = repairChanges(view.state.doc, entry.beforeUndo)
    dispatchSync(view, changes.empty ? undefined : repairTransaction(view.state, changes))
  }
}

function dispatchSync(view: EditorHandle, transaction: Transaction | undefined): void {
  if (transaction) {
    view.dispatch(transaction)
  }
}
