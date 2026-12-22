import { type LocalBlock, withBlocks } from './block_placement.js'
import {
  type ChecklistCopy,
  type ChecklistItem,
  type ItemContent,
  type LineRange,
  type Mirror,
  type ParseOptions,
  type ParseResult,
  parseNote,
} from './checklist_parser.js'
import {
  checklistOf,
  contentAt,
  MIRROR,
  type Place,
  sameChecklist,
  sameItem,
  sameLines,
  sameStructure,
} from './content_equality.js'
import {
  editedItemLines,
  editedMirrorLines,
  newItemLines,
  newPreambleLines,
  renumbered,
  type SourceLines,
  type SourceList,
  sliceLines,
  sourceList,
} from './item_lines.js'
import { noteIndentUnit } from './list_format.js'
import { classifyLines, joinNote, replaceLines, splitNote } from './note_lines.js'
import type { BaseChecklist } from './sync_base.js'

/** What the copies and mirrors of a note should hold. */
export interface WriteTarget {
  /** By item ID. Items that are not in it keep their content. */
  readonly items: ReadonlyMap<string, ItemContent>
  /** By checklist ID. `items` must hold every item a copy may lack. */
  readonly checklists: ReadonlyMap<string, BaseChecklist>
}

/** The lines that replace a part of the note. */
interface Replacement {
  readonly range: LineRange
  readonly lines: readonly string[]
}

/** One copy of a checklist and what it should hold. */
interface CopyRewrite {
  readonly copy: ChecklistCopy
  /** The mirrors inside the copy. */
  readonly mirrors: readonly Mirror[]
  readonly list: SourceList
  readonly goal: BaseChecklist
  readonly items: WriteTarget['items']
}

// Not a valid checklist ID, so an item with this owner is a mirror in every copy.
const NO_CHECKLIST = ''

/**
 * Give every healthy copy and mirror in the note the target content. Pass the options the note was
 * read with. Only what differs is replaced: a state is one character, and a list is put together
 * again only if its structure or preamble differs. Each copy keeps its own formatting, its mirrors
 * and its tasks without an ID.
 *
 * Throws if the result would not read back as the target, rather than write something that the next
 * sync would take for a change by the user.
 */
export function applyDecision(
  markdown: string,
  target: WriteTarget,
  options: ParseOptions = {},
): string {
  const parsed = parseNote(markdown, options)
  const note = splitNote(markdown)
  const source = { lines: note.lines, classified: classifyLines(note.lines) }
  const noteUnit = noteIndentUnit(source.classified)
  const replacements = [
    ...parsed.checklists.flatMap((copy) =>
      copyReplacement(source, noteUnit, { copy, mirrors: parsed.mirrors, target }),
    ),
    ...parsed.mirrors
      .filter((mirror) => mirror.checklistId === undefined)
      .flatMap((mirror) => {
        const content = target.items.get(mirror.id)
        const { range } = mirror
        return !content || isUpToDate(mirror, content)
          ? []
          : [
              {
                range,
                lines: editedMirrorLines(sliceLines(source, range), mirror, content, noteUnit),
              },
            ]
      }),
  ].sort((a, b) => b.range.start - a.range.start)
  if (replacements.length === 0) {
    return markdown
  }
  // From the bottom up, so that the ranges above stay valid.
  const written = joinNote(
    replacements.reduce(
      (result, { range, lines }) => replaceLines(result, range.start, range.end, lines),
      note,
    ),
  )
  checkWritten(parsed, parseNote(written, optionsAfter(target, options)), target)
  return written
}

function isUpToDate(mirror: ItemContent, content: ItemContent): boolean {
  return sameItem(contentAt(mirror, MIRROR), contentAt(content, MIRROR))
}

function copyReplacement(
  source: SourceLines,
  noteUnit: string,
  {
    copy,
    mirrors,
    target,
  }: {
    readonly copy: ChecklistCopy
    readonly mirrors: readonly Mirror[]
    readonly target: WriteTarget
  },
): readonly Replacement[] {
  const rewrite: CopyRewrite = {
    copy,
    mirrors: mirrors.filter(({ range }) => isInside(range, copy.listRange)),
    list: sourceList(sliceLines(source, copy.listRange), noteUnit),
    goal: target.checklists.get(copy.id) ?? checklistOf(copy),
    items: target.items,
  }
  if (holdsGoal(rewrite, copy, rewrite.mirrors)) {
    return []
  }
  const attempts = [
    ...(sameChecklist(checklistOf(copy), rewrite.goal) ? [() => editedInPlace(rewrite)] : []),
    () => rebuilt(rewrite, true),
    // The indents of single lines can differ from the rest of the list, so that a kept line gets
    // another depth in its new place. This attempt keeps only the format of the list.
    () => rebuilt(rewrite, false),
  ]
  for (const attempt of attempts) {
    const lines = attempt()
    if (lines.length > 0 && readsAsGoal(lines, rewrite)) {
      return [{ range: copy.listRange, lines }]
    }
  }
  throw new Error(`Cannot write checklist ${copy.id}: it would not read back as intended`)
}

/** The list with new contents in the same places. */
function editedInPlace(rewrite: CopyRewrite): readonly string[] {
  const { copy, mirrors, list } = rewrite
  const preamble = list.lines.slice(0, preambleEnd(rewrite))
  const parts = [
    ...copy.items.map((item) => ({ range: item.range, lines: itemLines(rewrite, item) })),
    ...mirrors.map((mirror) => ({ range: mirror.range, lines: mirrorLines(rewrite, mirror) })),
  ].sort((a, b) => a.range.start - b.range.start)
  return [...preamble, ...parts.flatMap(({ lines }) => lines)]
}

/** The list put together from the goal. `keepsLines` says to use the old lines where possible. */
function rebuilt(rewrite: CopyRewrite, keepsLines: boolean): readonly string[] {
  const { copy, list, goal } = rewrite
  const oldItems = new Map(copy.items.map((item) => [item.id, item]))
  const preamble =
    keepsLines && sameLines(checklistOf(copy).preamble, goal.preamble)
      ? list.lines.slice(0, preambleEnd(rewrite))
      : newPreambleLines(goal.preamble, list)
  const items = goal.items.map(({ id, depth }) => {
    const old = oldItems.get(id)
    if (keepsLines && old?.depth === depth) {
      return itemLines(rewrite, old)
    }
    const content = rewrite.items.get(id) ?? old
    if (!content) {
      throw new Error(`Cannot write checklist ${copy.id}: the content of ${id} is not known`)
    }
    return newItemLines(id, content, depth, list)
  })
  return withBlocks(withNumbers([preamble, ...items], list), localBlocks(rewrite))
}

function withNumbers(
  segments: ReadonlyArray<readonly string[]>,
  { format }: SourceList,
): ReadonlyArray<readonly string[]> {
  const lines = segments.flat()
  const numbered = renumbered(lines, { lines, classified: classifyLines(lines) }, format)
  let start = 0
  return segments.map(({ length }) => {
    start += length
    return numbered.slice(start - length, start)
  })
}

/** The mirrors and the tasks without an ID, in their order. */
function localBlocks(rewrite: CopyRewrite): readonly LocalBlock[] {
  const { copy, mirrors, list, goal } = rewrite
  // Segment 0 is the preamble.
  const segments = new Map(goal.items.map(({ id }, i) => [id, i + 1]))
  const newItems = copy.items.filter(({ id }) => id === undefined)
  const segmentAbove = (line: number): number =>
    copy.items.reduce(
      (above, { id, range }) =>
        range.start < line && id !== undefined ? (segments.get(id) ?? above) : above,
      0,
    )
  return [
    ...newItems.map(({ range }) => ({
      line: range.start,
      lines: sliceLines(list, inList(copy, range)).lines,
      after: segmentAbove(range.start),
    })),
    ...mirrors.map((mirror) => ({
      line: mirror.range.start,
      lines: mirrorLines(rewrite, mirror),
      // Above the item itself, the mirror would become the list item.
      after: Math.max(segmentAbove(mirror.range.start), segments.get(mirror.id) ?? 0),
    })),
  ].sort((a, b) => a.line - b.line)
}

function itemLines({ copy, list, items }: CopyRewrite, item: ChecklistItem): readonly string[] {
  const content = (item.id === undefined ? undefined : items.get(item.id)) ?? item
  return editedItemLines(list, inList(copy, item.range), item, content)
}

function mirrorLines({ copy, list, items }: CopyRewrite, mirror: Mirror): readonly string[] {
  const content = items.get(mirror.id) ?? mirror
  const source = sliceLines(list, inList(copy, mirror.range))
  return isUpToDate(mirror, content)
    ? source.lines
    : editedMirrorLines(source, mirror, content, list.format.unit)
}

function preambleEnd({ copy, mirrors }: CopyRewrite): number {
  const starts = [...copy.items, ...mirrors].map(({ range }) => range.start)
  return Math.min(...starts) - copy.listRange.start
}

/** A range of the note as a range of the copy's list. */
function inList({ listRange }: ChecklistCopy, { start, end }: LineRange): LineRange {
  return { start: start - listRange.start, end: end - listRange.start }
}

/** True if the lines hold the goal, and still every mirror and task without an ID. */
function readsAsGoal(lines: readonly string[], rewrite: CopyRewrite): boolean {
  const { copy, mirrors, goal } = rewrite
  const goalIds = new Set(goal.items.map(({ id }) => id))
  const result = parseNote([...lines, '', `^${copy.id}`].join('\n'), {
    itemOwner: (id) => (goalIds.has(id) ? copy.id : NO_CHECKLIST),
  })
  const [written] = result.checklists
  return (
    written !== undefined &&
    holdsGoal(rewrite, written, result.mirrors) &&
    newItemTexts(written) === newItemTexts(copy) &&
    result.mirrors.map(({ id }) => id).join() === mirrors.map(({ id }) => id).join()
  )
}

function newItemTexts({ items }: ChecklistCopy): string {
  return items.flatMap(({ id, text }) => (id === undefined ? [text] : [])).join('\n')
}

function holdsGoal(
  { copy, goal, items }: Pick<CopyRewrite, 'copy' | 'goal' | 'items'>,
  written: ChecklistCopy,
  mirrors: readonly Mirror[],
): boolean {
  const oldItems = new Map(copy.items.map((item) => [item.id, item]))
  return (
    sameChecklist(checklistOf(written), goal) &&
    written.items.every((item) => {
      const content =
        item.id === undefined ? undefined : (items.get(item.id) ?? oldItems.get(item.id))
      const place: Place = { kind: 'item', depth: item.depth }
      return !content || sameItem(contentAt(item, place), contentAt(content, place))
    }) &&
    mirrors.every((mirror) => {
      const content = items.get(mirror.id)
      return !content || isUpToDate(mirror, content)
    })
  )
}

/** How the note reads once the target is the base. */
function optionsAfter({ checklists }: WriteTarget, options: ParseOptions): ParseOptions {
  const owners = new Map(
    Array.from(checklists).flatMap(([id, { items }]) =>
      items.map((item): [string, string] => [item.id, id]),
    ),
  )
  return {
    ...options,
    itemOwner: (id) => {
      const oldOwner = options.itemOwner?.(id)
      // An item that was removed can leave a mirror of itself in the copy.
      const isRemoved = oldOwner === undefined || checklists.has(oldOwner)
      return owners.get(id) ?? (isRemoved ? NO_CHECKLIST : oldOwner)
    },
  }
}

/** Check the note as a whole: a replaced part could change how the lines around it read. */
function checkWritten(before: ParseResult, after: ParseResult, target: WriteTarget): void {
  const copiesIn = ({ checklists }: ParseResult): readonly ChecklistCopy[] =>
    checklists.filter(({ id }) => target.checklists.has(id))
  const isComplete =
    copiesIn(before).length === copiesIn(after).length &&
    outsideMirrors(before).length === outsideMirrors(after).length
  const isRight =
    copiesIn(after).every((copy) => {
      const goal = target.checklists.get(copy.id)
      return goal !== undefined && sameStructure(checklistOf(copy).items, goal.items)
    }) &&
    outsideMirrors(after).every((mirror) => {
      const content = target.items.get(mirror.id)
      return !content || isUpToDate(mirror, content)
    })
  if (!isComplete || !isRight) {
    throw new Error('Cannot write the checklists of the note: they would not read back as intended')
  }
}

function outsideMirrors({ mirrors }: ParseResult): readonly Mirror[] {
  return mirrors.filter(({ checklistId }) => checklistId === undefined)
}

function isInside(inner: LineRange, outer: LineRange): boolean {
  return inner.start >= outer.start && inner.end <= outer.end
}
