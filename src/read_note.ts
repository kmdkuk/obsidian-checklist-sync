import { type SkippedItems, skippedItems } from './behind.js'
import { type ItemContent, type ParseResult, parseNote } from './checklist_parser.js'
import type { StateOccurrence } from './state_merge.js'
import { itemLines } from './state_writer.js'

/** The current text of a note, with what is known about when it was edited. */
export interface NoteSnapshot {
  readonly path: string
  readonly text: string
  /** Edit time in ms of every line that is not in `lineTimes`. */
  readonly mtime: number
  /** Edit time in ms by 0-based line, for the lines where it is known. */
  readonly lineTimes?: ReadonlyMap<number, number>
}

/** One occurrence of an item, with the content to store in the base if it wins. */
export interface Occurrence extends StateOccurrence {
  readonly id: string
  readonly content: ItemContent
}

/** A note as read for one sync. */
export interface ReadNote {
  readonly path: string
  readonly mtime: number
  readonly parsed: ParseResult
  /** Healthy list items and mirrors. */
  readonly occurrences: readonly Occurrence[]
  readonly skipped: SkippedItems
}

/** Parse a note. `behind` holds its entries in `SyncBase.behind`. */
export function toReadNote(
  { path, text, mtime, lineTimes }: NoteSnapshot,
  behind: ReadonlyMap<string, string> = new Map(),
): ReadNote {
  const parsed = parseNote(text)
  const healthy = itemLines(parsed)
  const skipped = skippedItems(text, healthy)
  const occurrences = healthy.map(({ id, line, content }) => ({
    id,
    path,
    line,
    state: content.state,
    time: lineTimes?.get(line) ?? mtime,
    // While a line is broken, the entry is about that line, and the healthy ones are in step.
    isBehind: !skipped.broken.has(id) && behind.get(id) === content.state,
    content,
  }))
  return { path, mtime, parsed, occurrences, skipped }
}

/** The occurrences of the given items in the notes, by item ID. */
export function occurrencesById(
  notes: readonly ReadNote[],
  itemIds: ReadonlySet<string>,
): ReadonlyMap<string, readonly Occurrence[]> {
  const groups = new Map<string, Occurrence[]>()
  for (const occurrence of notes.flatMap(({ occurrences }) => occurrences)) {
    const group = groups.get(occurrence.id)
    if (group) {
      group.push(occurrence)
    } else if (itemIds.has(occurrence.id)) {
      groups.set(occurrence.id, [occurrence])
    }
  }
  return groups
}
