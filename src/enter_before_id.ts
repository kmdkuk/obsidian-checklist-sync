import {
  ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  type Text,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import { isItemId } from './block_id.js'
import { ITEM_ID_AT_END } from './checklist_parser.js'
import { classifyLines } from './note_lines.js'
import { SYNC_ANNOTATION } from './sync_transaction.js'

// Why this exists: the item ID is the last thing on its line, and the cursor stays before it while
// the user types. Enter there would move the ID to the new line, so the item would lose its ID and
// the new item would take its place in every other copy.

/** Text that was inserted between the text of an item and its ID, starting with a line break. */
interface BreakBeforeId {
  /** The inserted text in the new document. */
  readonly from: number
  readonly to: number
  readonly text: string
  /** Whitespace before the ID that the change replaced. */
  readonly spaceBeforeId: string
  /** End of the line with the ID in the new document. */
  readonly lineEnd: number
}

/** What Shift+Enter inserts in a list item. */
const BREAK_AND_INDENT = /^\n[ \t]*$/

/** Puts a line break that the user types right before an item ID behind that ID. */
export const enterBeforeId: Extension = EditorState.transactionFilter.of(withBreakAfterId)

/** The transaction, followed by the change that moves the line break if there is one to move. */
function withBreakAfterId(tr: Transaction): TransactionSpec | readonly TransactionSpec[] {
  if (!canBeTyped(tr)) {
    return tr
  }
  const breaks = breaksBeforeId(tr)
  if (breaks.length === 0) {
    return tr
  }
  const changes = ChangeSet.of(
    breaks.flatMap(({ from, to, text, spaceBeforeId, lineEnd }) => [
      { from, to, insert: spaceBeforeId },
      { from: lineEnd, insert: text },
    ]),
    tr.changes.newLength,
  )
  // A cursor in the inserted text moves with it.
  const moved = (pos: number): number => {
    const around = breaks.find(({ from, to }) => pos >= from && pos <= to)
    return around ? changes.mapPos(around.lineEnd, -1) + pos - around.from : changes.mapPos(pos, -1)
  }
  const { ranges, mainIndex } = tr.newSelection
  const selection = EditorSelection.create(
    ranges.map(({ anchor, head }) => EditorSelection.range(moved(anchor), moved(head))),
    mainIndex,
  )
  // Combined with the transaction, so that its annotations and effects stay.
  return [tr, { changes, selection, sequential: true }]
}

function canBeTyped(tr: Transaction): boolean {
  if (!tr.docChanged || tr.annotation(SYNC_ANNOTATION) !== undefined) {
    return false
  }
  // Obsidian gives Shift+Enter no user event.
  return (
    tr.annotation(Transaction.userEvent) === undefined ||
    (tr.isUserEvent('input') && !tr.isUserEvent('input.paste') && !tr.isUserEvent('input.drop'))
  )
}

function breaksBeforeId(tr: Transaction): readonly BreakBeforeId[] {
  const { doc } = tr.startState
  const isUserEvent = tr.annotation(Transaction.userEvent) !== undefined
  const ranges: Array<{ readonly from: number; readonly to: number }> = []
  tr.changes.iterChangedRanges((from, to) => ranges.push({ from, to }))
  return ranges.flatMap(({ from: start, to }): BreakBeforeId[] => {
    const newStart = tr.changes.mapPos(start, -1)
    const newEnd = tr.changes.mapPos(to, 1)
    const old = doc.sliceString(start, to)
    const inserted = tr.newDoc.sliceString(newStart, newEnd)
    // Obsidian also replaces the character before the cursor by itself.
    const same = commonStart(old, inserted)
    const from = start + same
    const text = inserted.slice(same)
    // Without a user event only what Shift+Enter does counts, as it could be another plugin.
    if (!text.startsWith('\n') || !(isUserEvent || (from === to && BREAK_AND_INDENT.test(text)))) {
      return []
    }
    const id = idBehind(doc, from, to)
    if (!id) {
      return []
    }
    return [
      {
        from: newStart + same,
        to: newEnd,
        text,
        // What the user selected goes away, but the ID needs its space.
        spaceBeforeId: doc.sliceString(Math.max(from, id.textEnd), Math.max(to, id.textEnd)),
        lineEnd: tr.changes.mapPos(id.lineEnd, -1),
      },
    ]
  })
}

/** The item ID if only whitespace is between it and the range, which starts in its text. */
function idBehind(
  doc: Text,
  from: number,
  to: number,
): { readonly textEnd: number; readonly lineEnd: number } | undefined {
  const line = doc.lineAt(from)
  const match = ITEM_ID_AT_END.exec(line.text)
  const idStart = line.from + line.text.lastIndexOf('^')
  const isRightBefore = to <= idStart && doc.sliceString(to, idStart).trim() === ''
  if (!match || !isItemId(match[1] ?? '') || !isRightBefore) {
    return undefined
  }
  // The whole note, because the line can be in a code block.
  const task = classifyLines(doc.toString().split('\n'))[line.number - 1]
  const isInText = task?.kind === 'task' && doc.sliceString(line.from, from).includes(']')
  const textEnd = line.from + line.text.slice(0, match.index).trimEnd().length
  return isInText ? { textEnd, lineEnd: line.to } : undefined
}

function commonStart(a: string, b: string): number {
  let length = 0
  while (length < a.length && a[length] === b[length]) {
    length++
  }
  return length
}
