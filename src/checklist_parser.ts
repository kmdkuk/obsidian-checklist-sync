import { isChecklistId, isItemId } from './block_id.js'
import {
  type ClassifiedLine,
  classifyLines,
  indentWidth,
  lineDepths,
  splitNote,
  type TaskLine,
} from './note_lines.js'

/** 0-based line numbers, `end` exclusive. */
export interface LineRange {
  readonly start: number
  readonly end: number
}

/** A line without a checkbox. `depth` is relative: see where it is used. */
export interface BodyLine {
  /** `bullet` is a list item without a checkbox, `text` an indented continuation line. */
  readonly kind: 'bullet' | 'text'
  readonly depth: number
  /** Content without indent, marker and trailing spaces and tabs. */
  readonly text: string
}

/** What sync copies for one item: check state, text and the lines that belong to it. */
export interface ItemContent {
  /** The character inside the brackets, exactly as written. */
  readonly state: string
  /** Task text without the ID and without trailing spaces and tabs. */
  readonly text: string
  /** Depth is relative to the task line. It is 0 or less for a line that is not nested under it. */
  readonly lines: readonly BodyLine[]
}

/** One item of a checklist, without its place in a note. */
export interface ChecklistItemContent extends ItemContent {
  /** `ci-...`; absent for a new item without an ID. */
  readonly id?: string
  /** Nesting level in the checklist, 0 = top. */
  readonly depth: number
}

/** What sync copies for a whole checklist. Formatting (indent, bullet, numbers) is not in it. */
export interface ChecklistContent {
  /** Lines before the first task. Depth is absolute, 0 = top level of the list. */
  readonly preamble: readonly BodyLine[]
  /** List items only (not the mirrors inside the copy), in document order. */
  readonly items: readonly ChecklistItemContent[]
}

/** An item of a checklist copy in a note. */
export interface ChecklistItem extends ChecklistItemContent {
  /** The task line and the lines that belong to it. */
  readonly range: LineRange
}

/** One copy of a synced checklist in a note. */
export interface ChecklistCopy extends ChecklistContent {
  /** `ck-...` */
  readonly id: string
  readonly items: readonly ChecklistItem[]
  /** The list lines only. */
  readonly listRange: LineRange
  /** The `^ck-` line. */
  readonly idLine: number
}

/** An occurrence of an item that is not a list item of its own checklist. */
export interface Mirror extends ItemContent {
  /** `ci-...` */
  readonly id: string
  /** The task line and the lines that belong to it. */
  readonly range: LineRange
  /** The checklist whose copy the mirror sits in, if any. */
  readonly checklistId?: string
}

/**
 * What is wrong with a marker:
 * - `checklist-id-without-list`: a `^ck-` line that does not follow a list and exactly one blank
 *   line, or a `^ck-` block ID at the end of another line.
 * - `invalid-checklist-id`: a line holding only `^ck-...` that is not a valid ID.
 * - `invalid-item-id`: a `^ci-...` block ID at a line end that is not a valid ID.
 * - `item-id-on-non-task-line`: a valid `^ci-...` block ID on a line without a checkbox.
 * - `checklist-without-items`: the list above a valid `^ck-` line has no items. The user may be
 *   emptying this copy, which must not empty the others.
 * - `checklist-split`: a blank line or text cuts items off the top of a copy.
 * - `item-in-two-checklists`: the copy lists an item that another checklist lists too.
 */
export type DiagnosticCode =
  | 'checklist-id-without-list'
  | 'invalid-checklist-id'
  | 'invalid-item-id'
  | 'item-id-on-non-task-line'
  | 'checklist-without-items'
  | 'checklist-split'
  | 'item-in-two-checklists'

/** A marker the parser cannot use. */
export interface Diagnostic {
  readonly code: DiagnosticCode
  /** 0-based line number. */
  readonly line: number
  /** English, says what is wrong. */
  readonly message: string
  /** The copy this diagnostic disables, if any. */
  readonly checklistId?: string
  /** The mirror this diagnostic disables, if any. */
  readonly itemId?: string
}

/** Everything sync needs from one note, each list in document order. */
export interface ParseResult {
  /** Copies without diagnostics. */
  readonly checklists: readonly ChecklistCopy[]
  /** Mirrors without diagnostics. */
  readonly mirrors: readonly Mirror[]
  readonly diagnostics: readonly Diagnostic[]
}

/** Knowledge from outside the note. */
export interface ParseOptions {
  /**
   * Checklist that owns an item ID (from the index). A task line inside a copy of checklist A
   * whose ID is owned by B is a mirror, not an item.
   */
  readonly itemOwner?: (itemId: string) => string | undefined
  /** Items that two checklists claim. Copies that list one of them are diagnostics. */
  readonly contestedIds?: ReadonlySet<string>
  /**
   * Set it once every new item has got an ID. A copy where no list item has an ID then counts as a
   * checklist without items.
   */
  readonly requiresItemIds?: boolean
}

/** A list followed by a valid checklist ID line. */
interface MarkedList {
  readonly id: string
  readonly idLine: number
  readonly range: LineRange
}

/** A marked list as parsed, with what is wrong with the list as a whole. */
interface ParsedList {
  readonly copy: ChecklistCopy
  readonly mirrors: readonly Mirror[]
  /** The lists above with items that are cut off this one. */
  readonly splitOff: readonly LineRange[]
  readonly problem: DiagnosticCode | undefined
}

/** A task line with the lines that belong to it. */
interface Occurrence extends ItemContent {
  readonly id?: string
  readonly depth: number
  readonly range: LineRange
}

const CHECKLIST_ID_LINE = /^[ \t]*\^(ck-\S*)[ \t]*$/
const CHECKLIST_ID_AT_END = /[ \t]\^ck-\S*[ \t]*$/
/**
 * Matches a `^ci-...` block ID at the end of a line, with the whitespace before it; group 1 is the
 * ID.
 */
export const ITEM_ID_AT_END = /(?:^|[ \t])\^(ci-\S*)[ \t]*$/

const MESSAGES: Readonly<Record<DiagnosticCode, string>> = {
  'checklist-id-without-list':
    'The checklist ID must be on its own line, after a list and exactly one blank line',
  'invalid-checklist-id': 'The checklist ID may contain only letters, digits and hyphens',
  'invalid-item-id': 'The item ID may contain only letters, digits and hyphens',
  'item-id-on-non-task-line': 'The item ID is on a line that has no checkbox',
  'checklist-without-items': 'The checklist has no items that can be synced',
  'checklist-split':
    'A blank line or text splits the checklist; remove it, or put a heading there to split the list',
  'item-in-two-checklists': 'The checklist has an item that is also in another checklist',
}

/**
 * Find the synced checklists, mirrors and broken markers of a note (see ADR 0002). It never
 * throws: a marker it cannot use is a diagnostic, and the copy or mirror that holds it is left
 * out of the result.
 *
 * Known limits: a fenced code block inside a list item ends the checklist above it. Without
 * `itemOwner`, a task line whose ID belongs to a different checklist is reported as a list item
 * of the copy it sits in.
 */
export function parseNote(markdown: string, options: ParseOptions = {}): ParseResult {
  const { lines } = splitNote(markdown)
  const classified = classifyLines(lines)
  const lists: MarkedList[] = []
  const brokenRanges: LineRange[] = []
  const found: Diagnostic[] = []
  for (const [line, text] of lines.entries()) {
    const marker = readMarker(text, line, classified)
    if (typeof marker === 'string') {
      found.push({ code: marker, line, message: MESSAGES[marker] })
      const range = CHECKLIST_ID_LINE.test(text) ? nearestListAbove(classified, line) : undefined
      if (range) {
        brokenRanges.push(range)
      }
    } else if (marker) {
      lists.push(marker)
    }
  }

  const isHealthy = (range: LineRange): boolean => !found.some(({ line }) => contains(range, line))
  const parsedLists = lists.map((list) => parseMarkedList(lines, classified, list, options))
  const healthyLists = parsedLists.filter(
    ({ copy, problem }) => problem === undefined && isHealthy(copy.listRange),
  )
  // The items of a list with a broken checklist ID are not mirrors: they must not sync until the
  // user fixes the ID. The same goes for the part that is cut off a checklist.
  const splitOff = parsedLists.flatMap((list) => list.splitOff)
  const outside = mirrorsOutside(classified, [
    ...lists.map((list) => list.range),
    ...brokenRanges,
    ...splitOff,
  ])
  const listProblems = parsedLists.flatMap(({ copy, problem }): Diagnostic[] =>
    problem !== undefined && isHealthy(copy.listRange)
      ? [{ code: problem, line: copy.idLine, message: MESSAGES[problem], checklistId: copy.id }]
      : [],
  )
  return {
    checklists: healthyLists.map(({ copy }) => copy),
    mirrors: [
      ...healthyLists.flatMap(({ mirrors }) => mirrors),
      ...outside.filter((mirror) => isHealthy(mirror.range)),
    ].sort((x, y) => x.range.start - y.range.start),
    diagnostics: [
      ...found.map((diagnostic) => withDisabled(diagnostic, lists, outside)),
      ...listProblems,
    ].sort((x, y) => x.line - y.line),
  }
}

/** The list a valid checklist ID line marks, the problem with a broken marker, or neither. */
function readMarker(
  text: string,
  line: number,
  classified: readonly ClassifiedLine[],
): MarkedList | DiagnosticCode | undefined {
  const parsed = classified[line]
  if (!parsed || parsed.kind === 'ignored') {
    return undefined
  }
  const id = CHECKLIST_ID_LINE.exec(text)?.[1]
  if (id !== undefined) {
    if (!isChecklistId(id)) {
      return 'invalid-checklist-id'
    }
    const range =
      classified[line - 1]?.kind === 'blank' ? listRangeEndingAt(classified, line - 1) : undefined
    return range ? { id, idLine: line, range } : 'checklist-id-without-list'
  }
  if (CHECKLIST_ID_AT_END.test(text)) {
    return 'checklist-id-without-list'
  }
  const itemId = ITEM_ID_AT_END.exec(parsed.kind === 'task' ? parsed.rest : text)?.[1]
  if (itemId === undefined) {
    return undefined
  }
  if (!isItemId(itemId)) {
    return 'invalid-item-id'
  }
  return parsed.kind === 'task' ? undefined : 'item-id-on-non-task-line'
}

/** The list a broken checklist ID line was meant for: the one above it, after any blank lines. */
function nearestListAbove(
  classified: readonly ClassifiedLine[],
  idLine: number,
): LineRange | undefined {
  let end = idLine
  while (classified[end - 1]?.kind === 'blank') {
    end--
  }
  return listRangeEndingAt(classified, end)
}

/** The list whose last line is just above line `end`. */
export function listRangeEndingAt(
  classified: readonly ClassifiedLine[],
  end: number,
): LineRange | undefined {
  let start = end
  // Indented lines above the first list item are not under one, so they do not move the start.
  for (let i = end - 1; i >= 0 && isListPart(classified[i]); i--) {
    if (classified[i]?.kind !== 'indented') {
      start = i
    }
  }
  return start < end ? { start, end } : undefined
}

function isListPart(line: ClassifiedLine | undefined): boolean {
  return line?.kind === 'task' || line?.kind === 'list-item' || line?.kind === 'indented'
}

function parseMarkedList(
  lines: readonly string[],
  classified: readonly ClassifiedLine[],
  list: MarkedList,
  options: ParseOptions,
): ParsedList {
  const { copy, mirrors } = parseCopy(classified, list, options)
  const present = new Set([...copy.items, ...mirrors].map(({ id }) => id))
  const parts = listsBefore(lines, classified, list.range.start).flatMap((range) => {
    const ids = parseList(classified, range).occurrences.flatMap(({ id }) =>
      id !== undefined && options.itemOwner?.(id) === list.id ? [id] : [],
    )
    return ids.length > 0 ? [{ range, ids }] : []
  })
  const isCutOff = parts.some(({ ids }) => ids.some((id) => !present.has(id)))
  return {
    copy,
    mirrors,
    splitOff: isCutOff ? parts.map(({ range }) => range) : [],
    problem: listProblem(copy, isCutOff, options),
  }
}

function listProblem(
  { items }: ChecklistCopy,
  isCutOff: boolean,
  { contestedIds, requiresItemIds }: ParseOptions,
): DiagnosticCode | undefined {
  if (isCutOff) {
    return 'checklist-split'
  }
  if (!items.some(({ id }) => id !== undefined || requiresItemIds !== true)) {
    return 'checklist-without-items'
  }
  return items.some(({ id }) => id !== undefined && contestedIds?.has(id) === true)
    ? 'item-in-two-checklists'
    : undefined
}

/**
 * The lists above a list with only blank lines and text between them, from the bottom up. Not past
 * a checklist ID, because the list above that is another copy.
 */
function listsBefore(
  lines: readonly string[],
  classified: readonly ClassifiedLine[],
  start: number,
): readonly LineRange[] {
  const ranges: LineRange[] = []
  for (let i = start - 1; i >= 0; i--) {
    const kind = classified[i]?.kind
    if (kind === 'heading' || kind === 'ignored' || /^[ \t]*\^ck-/.test(lines[i] ?? '')) {
      break
    }
    // Indented text can also stand under a paragraph.
    const range = isListPart(classified[i]) ? listRangeEndingAt(classified, i + 1) : undefined
    if (range) {
      ranges.push(range)
      i = range.start
    }
  }
  return ranges
}

function parseCopy(
  classified: readonly ClassifiedLine[],
  list: MarkedList,
  { itemOwner }: ParseOptions,
): { copy: ChecklistCopy; mirrors: Mirror[] } {
  const { preamble, occurrences } = parseList(classified, list.range)
  const items: ChecklistItem[] = []
  const mirrors: Mirror[] = []
  const seen = new Set<string>()
  for (const occurrence of occurrences) {
    const { id } = occurrence
    if (id !== undefined && (seen.has(id) || (itemOwner?.(id) ?? list.id) !== list.id)) {
      mirrors.push({ ...toMirror(occurrence, id), checklistId: list.id })
    } else {
      items.push(occurrence)
    }
    if (id !== undefined) {
      seen.add(id)
    }
  }
  const copy = { id: list.id, preamble, items, listRange: list.range, idLine: list.idLine }
  return { copy, mirrors }
}

/** Split a list into the lines before the first task and one occurrence per task line. */
function parseList(
  classified: readonly ClassifiedLine[],
  { start, end }: LineRange,
): { preamble: readonly BodyLine[]; occurrences: Occurrence[] } {
  const list = classified.slice(start, end)
  const depths = lineDepths(list)
  const taskIndexes = [...list.keys()].filter((i) => list[i]?.kind === 'task')
  const occurrences = taskIndexes.flatMap((from, n) => {
    const task = list[from]
    const to = taskIndexes[n + 1] ?? list.length
    const depth = depths[from] ?? 0
    return task?.kind === 'task'
      ? {
          ...parseTask(task),
          depth,
          lines: bodyLines(list.slice(from + 1, to), depths.slice(from + 1, to), depth),
          range: { start: start + from, end: start + to },
        }
      : []
  })
  return { preamble: bodyLines(list.slice(0, taskIndexes[0]), depths, 0), occurrences }
}

function parseTask({ state, rest }: TaskLine): { id?: string; state: string; text: string } {
  const match = ITEM_ID_AT_END.exec(rest)
  const id = match?.[1]
  if (match && id !== undefined && isItemId(id)) {
    return { id, state, text: trimLineEnd(rest.slice(0, match.index)) }
  }
  return { state, text: trimLineEnd(rest) }
}

function bodyLines(
  lines: readonly ClassifiedLine[],
  depths: readonly number[],
  taskDepth: number,
): readonly BodyLine[] {
  return lines.flatMap((line, i): BodyLine[] => {
    if (line.kind !== 'list-item' && line.kind !== 'indented') {
      return []
    }
    const kind = line.kind === 'list-item' ? 'bullet' : 'text'
    return [{ kind, depth: (depths[i] ?? 0) - taskDepth, text: trimLineEnd(line.content) }]
  })
}

/** Remove trailing spaces and tabs only: other whitespace, such as U+3000, is the user's text. */
function trimLineEnd(text: string): string {
  let end = text.length
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) {
    end--
  }
  return text.slice(0, end)
}

/** Task lines with an item ID that are in none of the lists with a checklist ID, valid or not. */
function mirrorsOutside(
  classified: readonly ClassifiedLine[],
  listRanges: readonly LineRange[],
): Mirror[] {
  return classified.flatMap((line, start) => {
    if (line.kind !== 'task' || listRanges.some((range) => contains(range, start))) {
      return []
    }
    const range = { start, end: nestedLinesEnd(classified, start, line) }
    const occurrence = parseList(classified, range).occurrences[0]
    return occurrence?.id === undefined ? [] : [toMirror(occurrence, occurrence.id)]
  })
}

/** End of the lines without a checkbox directly under a task line and indented deeper. */
function nestedLinesEnd(
  classified: readonly ClassifiedLine[],
  taskLine: number,
  task: TaskLine,
): number {
  const taskWidth = indentWidth(task.indent)
  let end = taskLine + 1
  for (; end < classified.length; end++) {
    const line = classified[end]
    if (line?.kind !== 'list-item' && line?.kind !== 'indented') {
      break
    }
    if (indentWidth(line.indent) <= taskWidth) {
      break
    }
  }
  return end
}

function toMirror({ state, text, lines, range }: Occurrence, id: string): Mirror {
  return { id, state, text, lines, range }
}

/** Add the copy or mirror that the diagnostic disables. */
function withDisabled(
  diagnostic: Diagnostic,
  lists: readonly MarkedList[],
  outside: readonly Mirror[],
): Diagnostic {
  const list = lists.find(({ range }) => contains(range, diagnostic.line))
  if (list) {
    return { ...diagnostic, checklistId: list.id }
  }
  const mirror = outside.find(({ range }) => contains(range, diagnostic.line))
  return mirror ? { ...diagnostic, itemId: mirror.id } : diagnostic
}

function contains({ start, end }: LineRange, line: number): boolean {
  return line >= start && line < end
}
