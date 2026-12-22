import { CHECKLIST_ID_LINE, syncedListAt } from './checklist_at_cursor.js'
import { ITEM_ID_AT_END } from './checklist_parser.js'
import type { TextEdit } from './make_synced.js'
import { type ClassifiedLine, classifyLines, splitNote } from './note_lines.js'

/** The edits that unsync the checklist, or why there are none. */
export type UnsyncResult =
  | { readonly kind: 'edits'; readonly edits: readonly TextEdit[] }
  | { readonly kind: 'not-in-synced-checklist' }

/**
 * Edits that turn the synced checklist under the cursor back into a normal checklist (see ADR
 * 0002): they remove the `^ci-` IDs of its lines, its `^ck-` line and the blank line above that.
 * Only this copy changes. The edits are in document order and do not overlap.
 */
export function unsyncChecklist(markdown: string, cursorLine: number): UnsyncResult {
  const { lines } = splitNote(markdown)
  const classified = classifyLines(lines)
  const synced = syncedListAt(lines, classified, cursorLine)
  if (!synced) {
    return { kind: 'not-in-synced-checklist' }
  }
  const { range, idLine } = synced
  const edits = lines.slice(range.start, range.end).flatMap((text, i): TextEdit[] => {
    const line = range.start + i
    const ch = text.length - itemIdsLength(classified[line])
    return ch === text.length
      ? []
      : [{ from: { line, ch }, to: { line, ch: text.length }, text: '' }]
  })
  return { kind: 'edits', edits: [...edits, idLineRemoval(lines, idLine)] }
}

/** Length of the `^ci-` IDs at the end of a list line, with the whitespace that goes with them. */
function itemIdsLength(line: ClassifiedLine | undefined): number {
  const text = lineContent(line)
  // One ID at a time: a single pattern for a run of IDs could backtrack without end.
  let kept = text
  for (let match = ITEM_ID_AT_END.exec(kept); match; match = ITEM_ID_AT_END.exec(kept)) {
    kept = kept.slice(0, match.index)
  }
  return text.length - kept.length
}

/** The text of a list line after its indent and marker, which is the end of the line. */
function lineContent(line: ClassifiedLine | undefined): string {
  if (line?.kind === 'task') {
    return line.rest
  }
  return line?.kind === 'list-item' || line?.kind === 'indented' ? line.content : ''
}

/**
 * Remove the `^ck-` line, and the blank line above it if the list stays apart without it. If another
 * `^ck-` line would move up to the list and sync it again, only empty the line.
 */
function idLineRemoval(lines: readonly string[], idLine: number): TextEdit {
  const next = lines[idLine + 1]
  const isNextBlank = next === undefined || /^[ \t]*$/.test(next)
  if (CHECKLIST_ID_LINE.test(lines[isNextBlank ? idLine + 2 : idLine + 1] ?? '')) {
    const { length } = lines[idLine] ?? ''
    return { from: { line: idLine, ch: 0 }, to: { line: idLine, ch: length }, text: '' }
  }
  if (!isNextBlank) {
    return { from: { line: idLine, ch: 0 }, to: { line: idLine + 1, ch: 0 }, text: '' }
  }
  const lastListLine = idLine - 2
  return {
    from: { line: lastListLine, ch: (lines[lastListLine] ?? '').length },
    to: { line: idLine, ch: (lines[idLine] ?? '').length },
    text: '',
  }
}
