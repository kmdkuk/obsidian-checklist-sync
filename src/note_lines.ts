/** A note split into lines. `joinNote` gives back the exact original string. */
export interface NoteLines {
  /** Line texts without line endings. */
  readonly lines: readonly string[]
  /** `eols[i]` is the ending after `lines[i]`: '\n', '\r\n' or '' (last line only). */
  readonly eols: readonly string[]
}

/** A list item with a checkbox: `- [x] text`. */
export interface TaskLine {
  readonly kind: 'task'
  /** Leading whitespace. */
  readonly indent: string
  /** `-`, `*`, `+`, `12.` or `3)`. */
  readonly marker: string
  /** Whitespace between the marker and `[`. */
  readonly markerSpace: string
  /** The character inside the brackets. */
  readonly state: string
  /** Text after `]` and its whitespace. */
  readonly rest: string
}

/** A list item without a checkbox. */
export interface ListItemLine {
  readonly kind: 'list-item'
  /** Leading whitespace. */
  readonly indent: string
  /** `-`, `*`, `+`, `12.` or `3)`. */
  readonly marker: string
  /** Whitespace after the marker, '' if the line is only the marker. */
  readonly markerSpace: string
  /** Text after the marker space. */
  readonly content: string
}

/** A line that starts with whitespace and is nothing more specific. */
export interface IndentedLine {
  readonly kind: 'indented'
  /** Leading whitespace. */
  readonly indent: string
  /** Text after the indent. */
  readonly content: string
}

/** A line that is never part of a list. `ignored` is frontmatter or a fenced code block. */
export interface NonListLine {
  readonly kind: 'ignored' | 'blank' | 'heading' | 'other'
}

/** One line of a note with the parts its kind has. */
export type ClassifiedLine = TaskLine | ListItemLine | IndentedLine | NonListLine

/** What a line is, see `classifyLines`. */
export type LineKind = ClassifiedLine['kind']

/** Matches text that is a heading unless it is indented by 4 columns or more. */
export const HEADING_TEXT = /^#{1,6}(?:[ \t]|$)/

const TAB_WIDTH = 4
const BLANK = /^[ \t]*$/
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/
// The `s` flag lets `.` match U+2028 and similar characters, which do not end a line here.
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/su
const TASK_CONTENT = /^\[(.)\](?:[ \t]+(.*))?$/su
const INDENTED = /^([ \t]+)(.*)$/su
const FRONTMATTER_START = /^---[ \t]*$/
const FRONTMATTER_END = /^(?:---|\.\.\.)[ \t]*$/
// A fence can start on the first line of a list item. The info string of a backtick fence cannot
// contain a backtick.
const FENCE_START = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:(`{3,})[^`]*$|(~{3,}))/
const FENCE_END = /^[ \t]*(`{3,}|~{3,})[ \t]*$/

/** Split a note into lines, numbered as in the editor: a final newline gives a last empty line. */
export function splitNote(markdown: string): NoteLines {
  const lines: string[] = []
  const eols: string[] = []
  let start = 0
  for (const match of markdown.matchAll(/\r?\n/g)) {
    lines.push(markdown.slice(start, match.index))
    eols.push(match[0])
    start = match.index + match[0].length
  }
  lines.push(markdown.slice(start))
  eols.push('')
  return { lines, eols }
}

/** The inverse of `splitNote`. */
export function joinNote(note: NoteLines): string {
  return note.lines.map((line, i) => line + (note.eols[i] ?? '')).join('')
}

/**
 * Replace lines [start, end) with `replacement`. New line endings use the note's first ending
 * ('\n' if none); the ending after the last replaced line is kept. Neither side may be empty,
 * because then there is no line that could keep that ending.
 */
export function replaceLines(
  note: NoteLines,
  start: number,
  end: number,
  replacement: readonly string[],
): NoteLines {
  if (end <= start || replacement.length === 0) {
    throw new Error('Cannot replace an empty range or replace lines with nothing')
  }
  const newEol = note.eols[0] === '\r\n' ? '\r\n' : '\n'
  const lastEol = note.eols[end - 1] ?? ''
  const eols = replacement.map((_, i) => (i === replacement.length - 1 ? lastEol : newEol))
  return {
    lines: [...note.lines.slice(0, start), ...replacement, ...note.lines.slice(end)],
    eols: [...note.eols.slice(0, start), ...eols, ...note.eols.slice(end)],
  }
}

/** Width of leading whitespace in columns. A tab goes to the next multiple of 4. */
export function indentWidth(indent: string): number {
  let width = 0
  for (const char of indent) {
    width += char === '\t' ? TAB_WIDTH - (width % TAB_WIDTH) : 1
  }
  return width
}

/** Classify every line of a note. */
export function classifyLines(lines: readonly string[]): readonly ClassifiedLine[] {
  const bodyStart = frontmatterEnd(lines)
  let fence: string | undefined
  return lines.map((line, i): ClassifiedLine => {
    if (i < bodyStart) {
      return { kind: 'ignored' }
    }
    if (fence !== undefined) {
      if (closesFence(line, fence)) {
        fence = undefined
      }
      return { kind: 'ignored' }
    }
    const opening = FENCE_START.exec(line)
    if (opening) {
      fence = opening[1] ?? opening[2]
      return { kind: 'ignored' }
    }
    return classifyLine(line)
  })
}

/**
 * Nesting depth of each line of one list, 0 = top. Indented lines get the depth a list item with
 * their indent would have, but do not count as a level for the lines after them.
 */
export function lineDepths(list: readonly ClassifiedLine[]): readonly number[] {
  let levels: number[] = []
  return list.map((line) => {
    if (!('indent' in line)) {
      return 0
    }
    const width = indentWidth(line.indent)
    const outer = levels.filter((level) => level < width)
    if (line.kind !== 'indented') {
      levels = [...outer, width]
    }
    return outer.length
  })
}

/** Line number after the frontmatter, 0 if the note has none. */
function frontmatterEnd(lines: readonly string[]): number {
  if (!FRONTMATTER_START.test(lines[0] ?? '')) {
    return 0
  }
  return lines.findIndex((line, i) => i > 0 && FRONTMATTER_END.test(line)) + 1
}

function closesFence(line: string, fence: string): boolean {
  // A longer run of the same character starts with the opening run.
  return FENCE_END.exec(line)?.[1]?.startsWith(fence) ?? false
}

function classifyLine(line: string): ClassifiedLine {
  if (BLANK.test(line)) {
    return { kind: 'blank' }
  }
  if (HEADING.test(line)) {
    return { kind: 'heading' }
  }
  const item = LIST_ITEM.exec(line)
  if (item) {
    return classifyListItem(item)
  }
  const indented = INDENTED.exec(line)
  if (indented) {
    return { kind: 'indented', indent: indented[1] ?? '', content: indented[2] ?? '' }
  }
  return { kind: 'other' }
}

function classifyListItem(item: RegExpExecArray): TaskLine | ListItemLine {
  const [, indent = '', marker = '', markerSpace = '', content = ''] = item
  const task = TASK_CONTENT.exec(content)
  if (task) {
    const [, state = '', rest = ''] = task
    return { kind: 'task', indent, marker, markerSpace, state, rest }
  }
  return { kind: 'list-item', indent, marker, markerSpace, content }
}
