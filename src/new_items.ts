import { newItemId, type RandomBytes } from './block_id.js'
import { blockIdsIn } from './checklist_index.js'
import { type ParseOptions, type ParseResult, parseNote } from './checklist_parser.js'
import { hasUserBlockId } from './make_synced.js'
import { classifyLines, joinNote, splitNote } from './note_lines.js'

/** A new item that cannot get an item ID, because its line ends with a block ID of the user. */
export interface ItemWithUserId {
  /** 0-based line number. */
  readonly line: number
  readonly text: string
}

/**
 * Add an ID to every new item of the healthy checklist copies in the note (ADR 0002, "New items
 * without an ID"). An item without text gets none: the user is still writing it. Nor does a line
 * that ends with the user's own block ID, because a line can hold only one.
 *
 * New IDs are not in `avoid` or in the note, ignoring case. Spaces at the end of a line stay, so
 * that a cursor behind them stays before the ID.
 */
export function withNewItemIds(
  markdown: string,
  avoid: ReadonlySet<string>,
  options: ParseOptions = {},
  randomBytes?: RandomBytes,
): string {
  const newLines = newItems(markdown, parseNote(markdown, options))
    .filter(({ hasUserId }) => !hasUserId)
    .map(({ line }) => line)
  if (newLines.length === 0) {
    return markdown
  }
  // Obsidian treats block IDs case-insensitively, and new IDs are lowercase.
  const taken = new Set([...avoid, ...blockIdsIn(markdown)].map((id) => id.toLowerCase()))
  const ids = new Map<number, string>()
  for (const line of newLines) {
    const id = newItemId(taken, randomBytes)
    taken.add(id)
    ids.set(line, id)
  }
  const { lines, eols } = splitNote(markdown)
  return joinNote({
    lines: lines.map((text, line) => {
      const id = ids.get(line)
      return id === undefined ? text : `${text} ^${id}`
    }),
    eols,
  })
}

/** The new items that stay in their copy only, because the user's block ID takes the place. */
export function itemsWithUserId(markdown: string, parsed: ParseResult): readonly ItemWithUserId[] {
  return newItems(markdown, parsed)
    .filter(({ hasUserId }) => hasUserId)
    .map(({ line, text }) => ({ line, text }))
}

/** List items with a text but without an ID. */
function newItems(
  markdown: string,
  { checklists }: ParseResult,
): ReadonlyArray<ItemWithUserId & { readonly hasUserId: boolean }> {
  const found = checklists
    .flatMap(({ items }) => items)
    .filter(({ id, text }) => id === undefined && text !== '')
  if (found.length === 0) {
    return []
  }
  const classified = classifyLines(splitNote(markdown).lines)
  return found.flatMap(({ range, text }) => {
    const task = classified[range.start]
    return task?.kind === 'task'
      ? [{ line: range.start, text, hasUserId: hasUserBlockId(task) }]
      : []
  })
}
