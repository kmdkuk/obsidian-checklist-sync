import { NOT_BEHIND, type SkippedIds, skippedIds } from './behind.js'
import {
  type ChecklistCopy,
  type ItemContent,
  type LineRange,
  type ParseOptions,
  type ParseResult,
  parseNote,
} from './checklist_parser.js'
import { checklistOf, contentAt, MIRROR, type Place } from './content_equality.js'
import type { BodyOccurrence, EditPosition, StateOccurrence } from './state_merge.js'
import type { BaseChecklist, BehindNote } from './sync_base.js'

/** The current text of a note, with what is known about when it was edited. */
export interface NoteSnapshot {
  readonly path: string
  readonly text: string
  /** Edit time in ms of the note, for everything the other times say nothing about. */
  readonly mtime: number
  /** Edit time in ms by 0-based line, for the lines where it is known. */
  readonly lineTimes?: ReadonlyMap<number, number>
  /** When the user last edited the note in an open editor, in ms. */
  readonly editedAt?: number
}

/** One occurrence of an item: a healthy list item or mirror. */
export interface Occurrence extends StateOccurrence, BodyOccurrence {
  readonly id: string
}

/** One healthy copy of a checklist. */
export interface NoteCopy extends EditPosition {
  /** `ck-...` */
  readonly id: string
  readonly checklist: BaseChecklist
  /** What this copy was last in step with, if that is not the base (see behind.ts). */
  readonly own?: BaseChecklist
  /** Its list items with an ID. */
  readonly items: readonly Occurrence[]
}

/** A note as read for one sync. */
export interface ReadNote {
  readonly path: string
  readonly text: string
  readonly parsed: ParseResult
  readonly copies: readonly NoteCopy[]
  /** The list items of all copies, and the mirrors. */
  readonly occurrences: readonly Occurrence[]
  readonly skipped: SkippedIds
}

/** A list item or mirror as the parser returns it. */
type ParsedItem = ItemContent & { readonly id?: string; readonly range: LineRange }

/** Parse a note. `behind` holds its entries in `SyncBase.behind`. */
export function toReadNote(
  snapshot: NoteSnapshot,
  behind: BehindNote = NOT_BEHIND,
  options: ParseOptions = {},
): ReadNote {
  const { path, text } = snapshot
  const parsed = parseNote(text, options)
  const skipped = skippedIds(text, parsed)
  // While a line is broken, the entry is about that line, and the healthy ones are in step.
  const ownEntry = <T>(entries: ReadonlyMap<string, T>, id: string): { own?: T } => {
    const own = skipped.broken.has(id) ? undefined : entries.get(id)
    return own === undefined ? {} : { own }
  }
  const toOccurrence = (item: ParsedItem, place: Place): readonly Occurrence[] => {
    const { id, range } = item
    if (id === undefined) {
      return []
    }
    const content = contentAt(item, place)
    const { own } = ownEntry(behind.items, id)
    return [
      {
        id,
        path,
        line: range.start,
        time: editTime(snapshot, range),
        state: content.state,
        isBehind: own?.state === content.state,
        content,
        place,
        ...(own && { own }),
      },
    ]
  }
  const copies = parsed.checklists.map((copy: ChecklistCopy) => ({
    id: copy.id,
    path,
    line: copy.listRange.start,
    time: editTime(snapshot, copy.listRange),
    checklist: checklistOf(copy),
    ...ownEntry(behind.checklists, copy.id),
    items: copy.items.flatMap((item) => toOccurrence(item, { kind: 'item', depth: item.depth })),
  }))
  const mirrors = parsed.mirrors.flatMap((mirror) => toOccurrence(mirror, MIRROR))
  const occurrences = [...copies.flatMap(({ items }) => items), ...mirrors].sort(
    (a, b) => a.line - b.line,
  )
  return { path, text, parsed, copies, occurrences, skipped }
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

/** When any of the lines was last edited. */
function editTime({ mtime, lineTimes, editedAt }: NoteSnapshot, { start, end }: LineRange): number {
  const times = Array.from(lineTimes ?? []).flatMap(([line, time]) =>
    line >= start && line < end ? [time] : [],
  )
  if (times.length > 0) {
    return Math.max(...times)
  }
  // A removed line leaves no time behind. An edit with a known line is still newer.
  return editedAt === undefined ? mtime : editedAt - 1
}
