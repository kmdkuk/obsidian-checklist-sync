import {
  type BodyLine,
  ITEM_ID_AT_END,
  type ItemContent,
  type LineRange,
} from './checklist_parser.js'
import { contentAt, MIRROR, sameLines } from './content_equality.js'
import {
  bodyDepth,
  bodyLine,
  indentAfter,
  indentAt,
  type ListFormat,
  listFormat,
  markerStyle,
  markerWriter,
  taskLine,
} from './list_format.js'
import { type ClassifiedLine, lineDepths, type TaskLine } from './note_lines.js'

/** A part of a note, line by line. */
export interface SourceLines {
  readonly lines: readonly string[]
  readonly classified: readonly ClassifiedLine[]
}

/** One list of a note, with the formatting a write keeps. */
export interface SourceList extends SourceLines {
  readonly depths: readonly number[]
  readonly format: ListFormat
}

/** The lines `[start, end)`. */
export function sliceLines(
  { lines, classified }: SourceLines,
  { start, end }: LineRange,
): SourceLines {
  return { lines: lines.slice(start, end), classified: classified.slice(start, end) }
}

/** Read a list. `noteUnit` is the indent to use if the list has no nested item. */
export function sourceList(source: SourceLines, noteUnit: string): SourceList {
  const { classified } = source
  return { ...source, depths: lineDepths(classified), format: listFormat(classified, noteUnit) }
}

/** The lines of a list item with new content. What does not differ stays as it is. */
export function editedItemLines(
  list: SourceList,
  { start, end }: LineRange,
  old: ItemContent,
  content: ItemContent,
): readonly string[] {
  const depth = list.depths[start] ?? 0
  const place = { kind: 'item', depth } as const
  const task = editedTaskLine(sliceLines(list, { start, end }), old, content)
  const lines = sameLines(contentAt(old, place).lines, contentAt(content, place).lines)
    ? list.lines.slice(start + 1, end)
    : bodyLines(content.lines, depth, list, start + 1)
  return [task, ...lines]
}

/** The lines of a mirror with new content. What does not differ stays as it is. */
export function editedMirrorLines(
  source: SourceLines,
  old: ItemContent,
  content: ItemContent,
  noteUnit: string,
): readonly string[] {
  const { lines } = contentAt(content, MIRROR)
  const body = sameLines(contentAt(old, MIRROR).lines, lines)
    ? source.lines.slice(1)
    : mirrorBodyLines(source, lines, noteUnit)
  return [editedTaskLine(source, old, content), ...body]
}

/** The lines of an item in the format of the list. Its numbers are not right yet. */
export function newItemLines(
  id: string,
  content: ItemContent,
  depth: number,
  list: SourceList,
): readonly string[] {
  const { format } = list
  const prefix = `${indentAt(format, depth)}${markerWriter(format.markers).next(depth)} `
  return [taskLine(prefix, content, id), ...bodyLines(content.lines, depth, list, 0)]
}

/** The lines of a preamble in the format of the list. */
export function newPreambleLines(
  preamble: readonly BodyLine[],
  list: SourceList,
): readonly string[] {
  return bodyLines(preamble, 0, list, 0)
}

/** Number the ordered items of one list again, from the first number of its old format. */
export function renumbered(
  lines: readonly string[],
  source: SourceLines,
  format: ListFormat,
): string[] {
  const depths = lineDepths(source.classified)
  const [top] = format.markers
  const nextNumbers: number[] = []
  return lines.map((text, i) => {
    const line = source.classified[i]
    const depth = depths[i] ?? 0
    nextNumbers.length = Math.min(nextNumbers.length, depth + 1)
    if (line?.kind !== 'task' && line?.kind !== 'list-item') {
      return text
    }
    const style = markerStyle(line.marker)
    if (style.kind === 'bullet') {
      return text
    }
    const topStart = top?.kind === 'ordered' ? top.start : style.start
    const number = nextNumbers[depth] ?? (depth === 0 ? topStart : 1)
    nextNumbers[depth] = number + 1
    const markerEnd = line.indent.length + line.marker.length
    return `${line.indent}${number}${style.delimiter}${text.slice(markerEnd)}`
  })
}

/** Lines without a checkbox of an item at `itemDepth` that stand below line `above` of the list. */
function bodyLines(
  lines: readonly BodyLine[],
  itemDepth: number,
  { classified, depths, format }: SourceList,
  above: number,
): readonly string[] {
  const markers = markerWriter(format.markers)
  for (const [i, line] of classified.slice(0, above).entries()) {
    markers.enter(depths[i] ?? 0)
    if (line.kind !== 'indented') {
      markers.next(depths[i] ?? 0)
    }
  }
  return lines.map((line) => {
    const depth = bodyDepth(line, itemDepth)
    return bodyLine(line, depth, indentAt(format, depth), markers)
  })
}

function mirrorBodyLines(
  { classified }: SourceLines,
  lines: readonly BodyLine[],
  noteUnit: string,
): readonly string[] {
  const [task, ...body] = classified
  const taskIndent = task && 'indent' in task ? task.indent : ''
  const [first] = body
  const unit =
    (first && 'indent' in first ? indentAfter(first.indent, taskIndent) : undefined) ?? noteUnit
  const bullet = body.find((line) => line.kind === 'list-item')
  const style = markerStyle(bullet?.marker ?? '-')
  // The same style at every depth, and always from 1: the number in the mirror's first bullet
  // may belong to the list around it.
  const markers = markerWriter([style.kind === 'ordered' ? { ...style, start: 1 } : style])
  return lines.map((line) =>
    bodyLine(line, line.depth, taskIndent + unit.repeat(line.depth), markers),
  )
}

/** The task line, which is the first of the lines, with another state and text. */
function editedTaskLine(
  { lines, classified }: SourceLines,
  old: ItemContent,
  content: ItemContent,
): string {
  const [line = ''] = lines
  const [task] = classified
  if (task?.kind !== 'task') {
    throw new Error('An item does not start with a task line')
  }
  const beforeState = `${task.indent}${task.marker}${task.markerSpace}[`
  const afterState = line.slice(beforeState.length + task.state.length)
  return (
    beforeState +
    content.state +
    (old.text === content.text ? afterState : withText(afterState, task, content.text))
  )
}

/** `afterState` is the line from the `]` on. Everything around the text stays. */
function withText(afterState: string, { rest }: TaskLine, text: string): string {
  const space = afterState.slice(1, afterState.length - rest.length) || ' '
  const match = ITEM_ID_AT_END.exec(rest)
  const id = match ? rest.slice(match.index) : ''
  if (text === '') {
    return `]${space}${id.replace(/^[ \t]/, '')}`
  }
  return `]${space}${text}${id.startsWith('^') ? ' ' : ''}${id}`
}
