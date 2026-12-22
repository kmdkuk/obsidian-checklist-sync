import type { Text } from '@codemirror/state'
import { isItemId } from './block_id.js'
import { ITEM_ID_AT_END } from './checklist_parser.js'
import { classifyLines } from './note_lines.js'
import type { StateEdit } from './state_writer.js'

// Why this exists: sync writes are not in the undo history, so that undo never reverts them. When
// sync has replaced a state that the user set, CodeMirror moves the user's undo step past that
// write: the character the step would delete is gone, but the one it inserts still goes in. The
// brackets then hold two characters (`[- ]`), and the line is no longer a task.

/** A line whose state sync wrote. */
export interface SyncedLine {
  /** Start of the line in the current document. */
  readonly pos: number
  /** `ci-...` */
  readonly id: string
}

/** The state a line had just before an undo or redo. */
export interface StateBeforeUndo extends SyncedLine {
  readonly state: string
}

const STATE_BRACKETS = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)(.*?)\](?=[ \t]|$)/su

/** The lines with the given 0-based numbers that end with an item ID. */
export function syncedLinesAt(doc: Text, lines: readonly number[]): readonly SyncedLine[] {
  // Lines of an earlier write can be gone after a later one.
  const existing = lines.filter((line) => line < doc.lines)
  return existing.flatMap((line) => {
    const { from, text } = doc.line(line + 1)
    const id = itemIdOf(text)
    return id === undefined ? [] : [{ pos: from, id }]
  })
}

/** The states of those of the given lines that are still tasks with the same item ID. */
export function statesAt(doc: Text, lines: readonly SyncedLine[]): readonly StateBeforeUndo[] {
  return lines.flatMap(({ pos, id }) => {
    const { text } = doc.lineAt(pos)
    const [task] = classifyLines([text])
    return task?.kind === 'task' && itemIdOf(text) === id ? [{ pos, id, state: task.state }] : []
  })
}

/**
 * Edits that put back the state of the lines whose brackets no longer hold exactly one character.
 * Lines that are valid, or that no longer have the same item ID, are left alone.
 */
export function repairEdits(doc: Text, before: readonly StateBeforeUndo[]): readonly StateEdit[] {
  const edits = before.flatMap(({ pos, id, state }): StateEdit[] => {
    const { number, text } = doc.lineAt(pos)
    const [, prefix, content] = STATE_BRACKETS.exec(text) ?? []
    if (prefix === undefined || content === undefined || itemIdOf(text) !== id) {
      return []
    }
    const { length } = Array.from(content)
    // A longer match with a bracket in it is the text of the line, such as `[a](link) [b]`.
    if (length === 1 || (length > 2 && content.includes(']'))) {
      return []
    }
    return [{ line: number - 1, from: prefix.length, to: prefix.length + content.length, state }]
  })
  // Two lines can have become one.
  return Array.from(new Map(edits.map((edit) => [edit.line, edit])).values())
}

function itemIdOf(line: string): string | undefined {
  const id = ITEM_ID_AT_END.exec(line)?.[1]
  return id !== undefined && isItemId(id) ? id : undefined
}
