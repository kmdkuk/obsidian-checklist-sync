import { Annotation, type EditorState, Transaction } from '@codemirror/state'
import type { StateEdit } from './state_writer.js'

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
