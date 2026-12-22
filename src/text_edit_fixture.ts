// Test helper that applies editor edits to a string, shared by several test files.
import type { TextEdit } from './make_synced.js'
import { splitNote } from './note_lines.js'

type Position = TextEdit['from']

function isAfter(a: Position, b: Position): boolean {
  return a.line > b.line || (a.line === b.line && a.ch > b.ch)
}

/** Editor transactions need edits that do not overlap; `applyEdits` also needs them in order. */
function assertValid(lines: readonly string[], edits: readonly TextEdit[]): void {
  const exists = ({ line, ch }: Position): boolean => {
    const text = lines[line]
    return text !== undefined && ch >= 0 && ch <= text.length
  }
  for (const [i, { from, to }] of edits.entries()) {
    if (!exists(from) || !exists(to) || isAfter(from, to)) {
      throw new Error(`Edit ${i} is not a range of the note`)
    }
    const previous = edits[i - 1]?.to
    if (previous && isAfter(previous, from)) {
      throw new Error(`Edit ${i} overlaps the one before it or is out of order`)
    }
  }
}

/** The note after the edits. Throws if an editor could not apply them. */
export function applyEdits(markdown: string, edits: readonly TextEdit[]): string {
  const { lines, eols } = splitNote(markdown)
  assertValid(lines, edits)
  const offset = ({ line, ch }: Position): number =>
    lines.slice(0, line).reduce((sum, text, i) => sum + text.length + (eols[i]?.length ?? 0), ch)
  // From the end, so that the offsets above stay valid.
  return [...edits]
    .reverse()
    .reduce(
      (text, edit) => text.slice(0, offset(edit.from)) + edit.text + text.slice(offset(edit.to)),
      markdown,
    )
}
