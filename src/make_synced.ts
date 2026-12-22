import { isItemId, newChecklistId, newItemId, type RandomBytes } from './block_id.js'
import { blockIdsIn } from './checklist_index.js'
import { type LineRange, listRangeEndingAt } from './checklist_parser.js'
import {
  type ClassifiedLine,
  classifyLines,
  type NoteLines,
  splitNote,
  type TaskLine,
} from './note_lines.js'

/** A text replacement in the note, 0-based line and character, `to` exclusive. Same shape as Obsidian's EditorChange. */
export interface TextEdit {
  readonly from: { readonly line: number; readonly ch: number }
  readonly to: { readonly line: number; readonly ch: number }
  readonly text: string
}

/** Why a checklist cannot be made synced. */
export type MakeSyncedRefusal =
  | { readonly kind: 'not-in-checklist' }
  | { readonly kind: 'already-synced' }
  | { readonly kind: 'user-block-id'; readonly line: number } // first offending line, 0-based

/** The edits that make the checklist synced, or why there are none. */
export type MakeSyncedResult =
  { readonly kind: 'edits'; readonly edits: readonly TextEdit[] } | MakeSyncedRefusal

/** A task line of the list, with its place in the note. */
interface ListTask {
  readonly line: number
  readonly task: TaskLine
}

// Valid or not: a broken ID line still says that the user meant the list to be synced.
const CHECKLIST_ID_LINE = /^[ \t]*\^ck-\S*[ \t]*$/
// What Obsidian reads as a block ID, plus broken `ci-` and `ck-` markers.
const BLOCK_ID_AT_END = /(?:^|[ \t])\^([A-Za-z0-9-]+|(?:ci|ck)-\S*)[ \t]*$/

/**
 * Edits that turn the checklist under the cursor into a synced checklist (see ADR 0002): a ` ^ci-`
 * ID on each task line that has none, and a `^ck-` ID line after the list. The edits are in
 * document order and do not overlap. New IDs are not in `usedIds` or in the note, ignoring case.
 */
export function makeChecklistSynced(
  markdown: string,
  cursorLine: number,
  usedIds: ReadonlySet<string>,
  randomBytes?: RandomBytes,
): MakeSyncedResult {
  const note = splitNote(markdown)
  const { lines } = note
  const classified = classifyLines(lines)
  if (isOnChecklistIdLine(lines, classified, cursorLine)) {
    return { kind: 'already-synced' }
  }
  const list = listAt(classified, cursorLine)
  if (!list) {
    return { kind: 'not-in-checklist' }
  }
  if (classified[list.end]?.kind === 'blank' && CHECKLIST_ID_LINE.test(lines[list.end + 1] ?? '')) {
    return { kind: 'already-synced' }
  }
  const tasks = tasksIn(classified, list)
  if (tasks.length === 0) {
    return { kind: 'not-in-checklist' }
  }
  const offending = tasks.find(({ task }) => hasUserBlockId(task))
  if (offending) {
    return { kind: 'user-block-id', line: offending.line }
  }
  // Obsidian treats block IDs case-insensitively, and new IDs are lowercase.
  const avoid = new Set([...usedIds, ...blockIdsIn(markdown)].map((id) => id.toLowerCase()))
  return { kind: 'edits', edits: syncEdits(note, list, tasks, { avoid, randomBytes }) }
}

/** What a new ID is made from. `syncEdits` adds each new ID to `avoid`. */
interface IdSource {
  readonly avoid: Set<string>
  readonly randomBytes: RandomBytes | undefined
}

/** The edits for a list that passed every check. */
function syncEdits(
  { lines, eols }: NoteLines,
  list: LineRange,
  tasks: readonly ListTask[],
  { avoid, randomBytes }: IdSource,
): readonly TextEdit[] {
  const edits: TextEdit[] = []
  // The only block IDs left on task lines are valid item IDs, which are kept.
  for (const { line } of tasks.filter(({ task }) => !BLOCK_ID_AT_END.test(task.rest))) {
    const id = newItemId(avoid, randomBytes)
    avoid.add(id)
    const text = lines[line] ?? ''
    edits.push(replaceFrom(line, text, text.replace(/[ \t]+$/, '').length, ` ^${id}`))
  }

  const eol = eols[0] === '\r\n' ? '\r\n' : '\n'
  // A non-blank next line would otherwise join the ID line's paragraph.
  const next = lines[list.end]
  const separator = next !== undefined && !/^[ \t]*$/.test(next) ? eol : ''
  const idLine = `${eol}${eol}^${newChecklistId(avoid, randomBytes)}${separator}`
  const last = list.end - 1
  // Not `at(-1)`: plugin code targets ES2021.
  const lastEdit = edits[edits.length - 1]
  if (lastEdit?.from.line === last) {
    // Two edits of one line would overlap.
    edits[edits.length - 1] = { ...lastEdit, text: lastEdit.text + idLine }
  } else {
    const text = lines[last] ?? ''
    edits.push(replaceFrom(last, text, text.length, idLine))
  }
  return edits
}

/** Replace everything from character `ch` to the end of the line. */
function replaceFrom(line: number, lineText: string, ch: number, text: string): TextEdit {
  return { from: { line, ch }, to: { line, ch: lineText.length }, text }
}

/** True if the cursor is on the ID line of a synced checklist. */
function isOnChecklistIdLine(
  lines: readonly string[],
  classified: readonly ClassifiedLine[],
  cursorLine: number,
): boolean {
  return (
    CHECKLIST_ID_LINE.test(lines[cursorLine] ?? '') &&
    classified[cursorLine]?.kind !== 'ignored' &&
    classified[cursorLine - 1]?.kind === 'blank' &&
    listRangeEndingAt(classified, cursorLine - 1) !== undefined
  )
}

/** The list that holds the line, undefined if the line is in none. */
function listAt(classified: readonly ClassifiedLine[], line: number): LineRange | undefined {
  if (!isListPart(classified[line])) {
    return undefined
  }
  let end = line + 1
  while (isListPart(classified[end])) {
    end++
  }
  const list = listRangeEndingAt(classified, end)
  // Indented lines above the first list item are not part of the list.
  return list && line >= list.start ? list : undefined
}

function isListPart(line: ClassifiedLine | undefined): boolean {
  return line?.kind === 'task' || line?.kind === 'list-item' || line?.kind === 'indented'
}

function tasksIn(
  classified: readonly ClassifiedLine[],
  { start, end }: LineRange,
): readonly ListTask[] {
  return classified
    .slice(start, end)
    .flatMap((task, i) => (task.kind === 'task' ? [{ line: start + i, task }] : []))
}

/** True if the line ends with a block ID that is not an item ID. A line can hold only one. */
function hasUserBlockId({ rest }: TaskLine): boolean {
  const id = BLOCK_ID_AT_END.exec(rest)?.[1]
  return id !== undefined && !isItemId(id)
}
