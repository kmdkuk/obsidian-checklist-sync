import type {
  BodyLine,
  ChecklistContent,
  ChecklistItemContent,
  ItemContent,
} from './checklist_parser.js'
import { bodyDepth } from './list_format.js'
import { HEADING_TEXT } from './note_lines.js'
import type { BaseChecklist, BaseItem } from './sync_base.js'

/** Where an occurrence of an item is. It limits the depths its lines can have. */
export type Place = { readonly kind: 'mirror' } | { readonly kind: 'item'; readonly depth: number }

/** The part of an item that is synced as its text: all but the check state. */
export type ItemBody = Pick<ItemContent, 'text' | 'lines'>

/** What `structureOf` needs to know about an item. Depth is absolute in the list. */
type PlacedItem = Pick<ChecklistItemContent, 'id' | 'depth' | 'lines'>

export const MIRROR: Place = { kind: 'mirror' }

/** True if both have the same check state, text and lines. */
export function sameItem(a: ItemContent, b: ItemContent): boolean {
  return a.state === b.state && sameBody(a, b)
}

/** True if both have the same text and lines. */
export function sameBody(a: ItemBody, b: ItemBody): boolean {
  return a.text === b.text && sameLines(a.lines, b.lines)
}

/** True if both hold the same lines without a checkbox. */
export function sameLines(a: readonly BodyLine[], b: readonly BodyLine[]): boolean {
  return sameList(a, b, sameBodyLine)
}

/** True if both hold the same items in the same order and nesting. */
export function sameStructure(a: readonly BaseItem[], b: readonly BaseItem[]): boolean {
  return sameList(a, b, (left, right) => left.id === right.id && left.depth === right.depth)
}

/** True if both have the same preamble and structure. */
export function sameChecklist(a: BaseChecklist, b: BaseChecklist): boolean {
  return sameLines(a.preamble, b.preamble) && sameStructure(a.items, b.items)
}

/**
 * The content as it reads back after it was written at this place. Compare an occurrence only with
 * content that went through this, or a write by sync would look like a change by the user.
 */
export function contentAt(content: ItemContent, place: Place): ItemContent {
  const lines = content.lines.map((line) => ({
    ...line,
    // A shallower line under a mirror would change the depth of the items below it, and outside a
    // checklist it would not belong to the mirror.
    depth:
      place.kind === 'mirror'
        ? Math.max(line.depth, 1)
        : bodyDepth(line, place.depth) - place.depth,
  }))
  return { state: content.state, text: content.text, lines }
}

/**
 * The structure of a list: its items with an ID, with the depths they have if every other task is
 * left out. Without that, a copy where the items are nested under a new item without an ID would
 * seem to nest them under each other.
 */
export function structureOf(
  preamble: readonly BodyLine[],
  items: readonly PlacedItem[],
): readonly BaseItem[] {
  // The old depths of the lines above that the next line can be nested under, by new depth.
  const levels: number[] = []
  const enter = (oldDepth: number, newDepth: number): void => {
    levels.length = Math.min(levels.length, newDepth)
    levels.push(oldDepth)
  }
  const enterBullets = (lines: readonly BodyLine[], oldDepth: number, newDepth: number): void => {
    // Continuation lines do not count as a level, see `lineDepths`.
    for (const line of lines.filter(({ kind }) => kind === 'bullet')) {
      enter(bodyDepth(line, oldDepth), bodyDepth(line, newDepth))
    }
  }
  enterBullets(preamble, 0, 0)
  return items.flatMap(({ id, depth, lines }) => {
    if (id === undefined) {
      return []
    }
    const shallower = levels.findIndex((level) => level >= depth)
    const newDepth = shallower === -1 ? levels.length : shallower
    enter(depth, newDepth)
    enterBullets(lines, depth, newDepth)
    return [{ id, depth: newDepth }]
  })
}

/** What the base stores for a copy: its preamble and structure. */
export function checklistOf({ preamble, items }: ChecklistContent): BaseChecklist {
  return {
    // As in `contentAt`: text under an indented first line can have the depth of that line.
    preamble: preamble.map((line) => ({ ...line, depth: bodyDepth(line, 0) })),
    items: structureOf(preamble, items),
  }
}

function sameBodyLine(a: BodyLine, b: BodyLine): boolean {
  return a.kind === b.kind && a.text === b.text && (a.depth === b.depth || isWidened(a))
}

/**
 * A write indents such a line by at least 4 columns, so that it is not a heading. In a list with a
 * small indent it then reads back at another depth.
 */
function isWidened({ kind, text }: BodyLine): boolean {
  return kind === 'text' && HEADING_TEXT.test(text)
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
