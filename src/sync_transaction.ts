import {
  Annotation,
  type ChangeSet,
  type EditorState,
  type Text,
  Transaction,
} from '@codemirror/state'
import type { StateEdit } from './state_writer.js'
import { textChanges } from './text_changes.js'

/**
 * Marks transactions made by sync, so that they do not count as edits by the user. The value holds
 * the 0-based numbers of the changed lines.
 */
export const SYNC_ANNOTATION = Annotation.define<readonly number[]>()

/**
 * The transaction that applies the edits to an open note. It is not added to the undo history, so
 * undo never reverts a sync, and it sets no selection, so the cursor stays where it is.
 */
export function syncTransaction(state: EditorState, edits: readonly StateEdit[]): Transaction {
  return state.update({
    changes: edits.map((edit) => {
      const start = state.doc.line(edit.line + 1).from
      return { from: start + edit.from, to: start + edit.to, insert: edit.state }
    }),
    annotations: [
      SYNC_ANNOTATION.of(edits.map(({ line }) => line)),
      Transaction.addToHistory.of(false),
    ],
  })
}

/** The same for a whole new text. Only what differs is replaced. Undefined if nothing does. */
export function syncTextTransaction(state: EditorState, text: string): Transaction | undefined {
  const changes = state.changes([...textChanges(state.doc.toString(), text)])
  return changes.empty
    ? undefined
    : state.update({
        changes,
        annotations: [
          SYNC_ANNOTATION.of(changedLines(changes, changes.apply(state.doc))),
          Transaction.addToHistory.of(false),
        ],
      })
}

/** The 0-based numbers of the lines in the new document that the changes touch. */
function changedLines(changes: ChangeSet, doc: Text): readonly number[] {
  const lines = new Set<number>()
  changes.iterChangedRanges((_fromA, _toA, from, to) => {
    for (let { number } = doc.lineAt(from); number <= doc.lineAt(to).number; number++) {
      lines.add(number - 1)
    }
  })
  return Array.from(lines)
}
