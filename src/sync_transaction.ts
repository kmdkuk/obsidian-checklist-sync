import {
  Annotation,
  type ChangeSet,
  type EditorState,
  type Text,
  Transaction,
} from '@codemirror/state'
import { textChanges } from './text_changes.js'

/**
 * Marks transactions made by sync, so that they do not count as edits by the user. The value holds
 * the 0-based numbers of the changed lines.
 */
export const SYNC_ANNOTATION = Annotation.define<readonly number[]>()

/**
 * The transaction that gives an open note a new text. Only what differs is replaced. It is not added
 * to the undo history, so undo never reverts a sync, and it sets no selection, so the cursor stays
 * where it is. Undefined if nothing differs.
 */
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

/**
 * The transaction that repairs lines after an undo, also outside the undo history. It names no
 * changed lines, because it only puts back text that was there before.
 */
export function repairTransaction(state: EditorState, changes: ChangeSet): Transaction {
  return state.update({
    changes,
    annotations: [SYNC_ANNOTATION.of([]), Transaction.addToHistory.of(false)],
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
