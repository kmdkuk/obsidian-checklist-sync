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
import type { StateEdit } from './state_writer.js'
import { syncTransaction } from './sync_transaction.js'
import { repairEdits } from './undo_repair.js'

/** The text of a note in an open editor, which can be newer than its file. */
export interface EditorText {
  readonly text: string
  /** When the user edited a line, in ms by 0-based line. Only lines edited in this editor. */
  readonly lineTimes: ReadonlyMap<number, number>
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
    this.entries.set(view, newEntry(this.noteOf(view.state)?.path))
  }

  /** An editor was closed. */
  closed(view: EditorHandle): void {
    this.entries.delete(view)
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
    const view = this.viewOf(path)
    if (!view) {
      return false
    }
    this.dispatchEdits(view, edit(view.state.doc.toString()))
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
    for (const [view, entry] of this.entries) {
      if (entry.path === path) {
        this.entries.set(view, newEntry(newPath))
      }
    }
  }

  private dispatchEdits(view: EditorHandle, edits: readonly StateEdit[]): void {
    if (edits.length === 0) {
      return
    }
    const transaction = syncTransaction(view.state, edits)
    this.expectCopies(view, transaction.newDoc.toString(), edits)
    view.dispatch(transaction)
  }

  /**
   * Obsidian copies a change to the other editors of the note about 10 ms later, as one change
   * without our annotation.
   */
  private expectCopies(source: EditorHandle, text: string, edits: readonly StateEdit[]): void {
    const path = this.entries.get(source)?.path
    for (const [view, entry] of this.entries) {
      const isOther = view !== source && entry.path === path && this.noteOf(view.state)?.isEditing
      if (isOther === true) {
        // An editor that has the text already gets no copy. Several quick writes arrive as one copy.
        // They do not move lines.
        const lines = [...(entry.expectedCopy?.lines ?? []), ...edits.map(({ line }) => line)]
        const expectedCopy =
          view.state.doc.toString() === text
            ? undefined
            : { text, lines: Array.from(new Set(lines)) }
        this.entries.set(view, { ...entry, expectedCopy })
      }
    }
  }

  private viewOf(path: string): EditorHandle | undefined {
    return Array.from(this.entries.keys()).find((view) => {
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
    this.dispatchEdits(view, repairEdits(view.state.doc, entry.beforeUndo))
  }
}
