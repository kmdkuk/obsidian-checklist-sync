// Which checklist the cursor is in, for the commands that act on it.
import { type LineRange, listRangeEndingAt } from './checklist_parser.js'
import type { ClassifiedLine } from './note_lines.js'

/** A list that has a `^ck-` line, valid or not. */
export interface SyncedList {
  /** The list lines only. */
  readonly range: LineRange
  /** The `^ck-` line. */
  readonly idLine: number
}

/** A `^ck-` line, valid or not: a broken one still says that the list was meant to be synced. */
export const CHECKLIST_ID_LINE = /^[ \t]*\^ck-\S*[ \t]*$/

/** The list that holds the line, undefined if the line is in none. */
export function listAt(classified: readonly ClassifiedLine[], line: number): LineRange | undefined {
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

/**
 * The synced list under the cursor: the cursor is on its `^ck-` line or on one of its list lines.
 * Undefined anywhere else, including the blank line between the two.
 */
export function syncedListAt(
  lines: readonly string[],
  classified: readonly ClassifiedLine[],
  cursorLine: number,
): SyncedList | undefined {
  if (isOnChecklistIdLine(lines, classified, cursorLine)) {
    const range = listRangeEndingAt(classified, cursorLine - 1)
    return range && { range, idLine: cursorLine }
  }
  const range = listAt(classified, cursorLine)
  if (!range || classified[range.end]?.kind !== 'blank') {
    return undefined
  }
  const idLine = range.end + 1
  return CHECKLIST_ID_LINE.test(lines[idLine] ?? '') ? { range, idLine } : undefined
}

/** True if the line is a `^ck-` line after a blank line. The list above it is not checked. */
function isOnChecklistIdLine(
  lines: readonly string[],
  classified: readonly ClassifiedLine[],
  cursorLine: number,
): boolean {
  return (
    CHECKLIST_ID_LINE.test(lines[cursorLine] ?? '') &&
    classified[cursorLine]?.kind !== 'ignored' &&
    classified[cursorLine - 1]?.kind === 'blank'
  )
}

function isListPart(line: ClassifiedLine | undefined): boolean {
  return line?.kind === 'task' || line?.kind === 'list-item' || line?.kind === 'indented'
}
