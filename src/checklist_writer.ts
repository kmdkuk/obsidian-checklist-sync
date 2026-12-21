import {
  type BodyLine,
  type ChecklistContent,
  type ChecklistItemContent,
  type ItemContent,
  type LineRange,
  type Mirror,
  type ParseOptions,
  parseNote,
} from './checklist_parser.js'
import {
  bodyDepth,
  bodyLine,
  indentAfter,
  indentAt,
  type ListFormat,
  listFormat,
  markerStyle,
  markerWriter,
  noteIndentUnit,
  taskLine,
} from './list_format.js'
import {
  type ClassifiedLine,
  classifyLines,
  joinNote,
  lineDepths,
  type NoteLines,
  replaceLines,
  splitNote,
} from './note_lines.js'

/** The list a mirror inside a checklist copy sits in. */
interface SurroundingList {
  readonly format: ListFormat
  /** Depth of the mirror's task line. */
  readonly depth: number
}

/** Lines of a mirror inside a copy, and how far below the start of the list they were. */
interface MirrorBlock {
  readonly offset: number
  readonly lines: readonly string[]
}

/**
 * Rewrite every healthy copy of `checklistId` in the note to `content`. Each copy keeps its own
 * formatting, and a copy that already has this content keeps its exact text. Mirrors inside a copy
 * keep their text and their line offset in the list.
 *
 * Throws if a copy would have no lines left, because its ID line would then follow no list.
 *
 * A rewrite can move an item below a mirror of itself in the same copy. The upper one then counts
 * as the list item, so call `applyMirror` for changed items first.
 */
export function applyChecklist(
  markdown: string,
  checklistId: string,
  content: ChecklistContent,
  options: ParseOptions = {},
): string {
  const { checklists, mirrors } = parseNote(markdown, options)
  let note = splitNote(markdown)
  const classified = classifyLines(note.lines)
  const noteUnit = noteIndentUnit(classified)
  // From the bottom up, so that the ranges above stay valid.
  for (const copy of [...checklists].reverse()) {
    if (copy.id !== checklistId || sameChecklist(copy, content)) {
      continue
    }
    const { start, end } = copy.listRange
    const format = listFormat(classified.slice(start, end), noteUnit)
    const mirrorBlocks = mirrors
      .filter(({ range }) => isInside(range, copy.listRange))
      .map(({ range }) => ({
        offset: range.start - start,
        lines: note.lines.slice(range.start, range.end),
      }))
    const lines = insertMirrors(renderChecklist(content, format), mirrorBlocks)
    if (lines.length === 0) {
      throw new Error(`Cannot write checklist ${checklistId}: it would have no lines left`)
    }
    note = replaceLines(note, start, end, lines)
  }
  return joinNote(note)
}

/**
 * Rewrite every healthy mirror of `itemId` (as `parseNote` reports them) to `content`. List items
 * with the same ID are not changed. A mirror that already has this content keeps its exact text.
 */
export function applyMirror(
  markdown: string,
  itemId: string,
  content: ItemContent,
  options: ParseOptions = {},
): string {
  const { checklists, mirrors } = parseNote(markdown, options)
  let note: NoteLines = splitNote(markdown)
  const classified = classifyLines(note.lines)
  const noteUnit = noteIndentUnit(classified)
  // From the bottom up, so that the ranges above stay valid.
  for (const mirror of [...mirrors].reverse()) {
    if (mirror.id !== itemId || sameItem(mirror, content)) {
      continue
    }
    const copy = checklists.find(({ listRange }) => isInside(mirror.range, listRange))
    const list = copy && surroundingList(classified, copy.listRange, mirror, noteUnit)
    const lines = renderMirror(classified, mirror, content, { list, noteUnit })
    note = replaceLines(note, mirror.range.start, mirror.range.end, lines)
  }
  return joinNote(note)
}

/** Lines of the preamble, then of each item. */
function renderChecklist(
  { preamble, items }: ChecklistContent,
  format: ListFormat,
): { preamble: readonly string[]; items: ReadonlyArray<readonly string[]> } {
  const markers = markerWriter(format.markers)
  const renderBody = (lines: readonly BodyLine[], itemDepth: number): string[] =>
    lines.map((line) => {
      const depth = bodyDepth(line, itemDepth)
      return bodyLine(line, depth, indentAt(format, depth), markers)
    })
  return {
    preamble: renderBody(preamble, 0),
    items: items.map((item) => {
      markers.enter(item.depth)
      const prefix = `${indentAt(format, item.depth)}${markers.next(item.depth)} `
      return [taskLine(prefix, item, item.id), ...renderBody(item.lines, item.depth)]
    }),
  }
}

/** Put each mirror at the first item boundary that is not above its old offset. */
function insertMirrors(
  { preamble, items }: ReturnType<typeof renderChecklist>,
  mirrors: readonly MirrorBlock[],
): readonly string[] {
  // Mirrors never go above the preamble: its lines would then belong to the mirror.
  const output = [...preamble]
  let inserted = 0
  for (const item of items) {
    let mirror = mirrors[inserted]
    while (mirror && output.length >= mirror.offset) {
      output.push(...mirror.lines)
      inserted++
      mirror = mirrors[inserted]
    }
    output.push(...item)
  }
  return [...output, ...mirrors.slice(inserted).flatMap(({ lines }) => lines)]
}

function surroundingList(
  classified: readonly ClassifiedLine[],
  { start, end }: LineRange,
  mirror: Mirror,
  noteUnit: string,
): SurroundingList {
  const list = classified.slice(start, end)
  return {
    format: listFormat(list, noteUnit),
    depth: lineDepths(list)[mirror.range.start - start] ?? 0,
  }
}

function renderMirror(
  classified: readonly ClassifiedLine[],
  { id, range }: Mirror,
  content: ItemContent,
  { list, noteUnit }: { list: SurroundingList | undefined; noteUnit: string },
): readonly string[] {
  const [task, ...body] = classified.slice(range.start, range.end)
  if (task?.kind !== 'task') {
    throw new Error(`Mirror ${id} does not start with a task line`)
  }
  const firstBody = body[0]
  const unit =
    (firstBody && 'indent' in firstBody ? indentAfter(firstBody.indent, task.indent) : undefined) ??
    list?.format.unit ??
    noteUnit
  const bullet = body.find((line) => line.kind === 'list-item')
  const style = markerStyle(bullet?.marker ?? '-')
  const itemDepth = list?.depth ?? 0
  // The same style at every depth, and always from 1: the number in the mirror's first bullet
  // may belong to the list around it.
  const uniform = style.kind === 'ordered' ? { ...style, start: 1 } : style
  const markers = markerWriter([uniform])

  const lines = content.lines.map((line) => {
    // Outside a checklist only deeper lines belong to the mirror.
    const depth = list ? bodyDepth(line, itemDepth) : Math.max(line.depth, 1)
    const indent =
      list && depth < itemDepth
        ? indentAt(list.format, depth)
        : task.indent + unit.repeat(depth - itemDepth)
    return bodyLine(line, depth, indent, markers)
  })
  return [taskLine(task.indent + task.marker + task.markerSpace, content, id), ...lines]
}

function isInside(inner: LineRange, outer: LineRange): boolean {
  return inner.start >= outer.start && inner.end <= outer.end
}

function sameChecklist(a: ChecklistContent, b: ChecklistContent): boolean {
  return sameList(a.preamble, b.preamble, sameBodyLine) && sameList(a.items, b.items, sameListItem)
}

function sameListItem(a: ChecklistItemContent, b: ChecklistItemContent): boolean {
  return a.id === b.id && a.depth === b.depth && sameItem(a, b)
}

function sameItem(a: ItemContent, b: ItemContent): boolean {
  return a.state === b.state && a.text === b.text && sameList(a.lines, b.lines, sameBodyLine)
}

function sameBodyLine(a: BodyLine, b: BodyLine): boolean {
  return a.kind === b.kind && a.depth === b.depth && a.text === b.text
}

function sameList<T>(
  a: readonly T[],
  b: readonly T[],
  same: (left: T, right: T) => boolean,
): boolean {
  return (
    a.length === b.length &&
    a.every((left, i) => {
      const right = b[i]
      return right !== undefined && same(left, right)
    })
  )
}
