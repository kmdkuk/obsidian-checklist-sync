import type {
  ChecklistCopy,
  ChecklistContent,
  ChecklistItem,
  ChecklistItemContent,
  ItemContent,
  LineRange,
  ParseResult,
} from './checklist_parser.js'

/** One copy of a checklist in the vault. */
export interface CopyLocation {
  readonly path: string
  readonly mtime: number
  readonly listRange: LineRange
  readonly idLine: number
}

/** A synced checklist with all its copies. */
export interface IndexedChecklist {
  /** `ck-...` */
  readonly id: string
  /** From the newest copy, ranges stripped. */
  readonly content: ChecklistContent
  /** Sorted by path (code point), then `idLine`. */
  readonly copies: readonly CopyLocation[]
}

/** One line with an item ID. */
export type ItemOccurrence =
  | {
      readonly kind: 'item'
      readonly path: string
      readonly mtime: number
      readonly range: LineRange
      readonly checklistId: string
      readonly content: ItemContent
    }
  | {
      readonly kind: 'mirror'
      readonly path: string
      readonly mtime: number
      readonly range: LineRange
      readonly checklistId?: string
      readonly content: ItemContent
    }

/** What the index keeps for one note. */
interface NoteEntry {
  readonly mtime: number
  readonly parsed: ParseResult
  readonly ids: ReadonlySet<string>
}

/** A copy as parsed, with its place in the vault. */
interface FoundCopy {
  readonly location: CopyLocation
  readonly copy: ChecklistCopy
}

const BLOCK_ID = /\^((?:ck|ci)-[A-Za-z0-9-]+)/g

/** Every `^ck-…` and `^ci-…` block ID in the text, with prefix, wherever it appears. */
export function blockIdsIn(markdown: string): ReadonlySet<string> {
  return new Set(Array.from(markdown.matchAll(BLOCK_ID), (match) => match[1] ?? ''))
}

/**
 * In-memory index of the synced checklists and item occurrences of the vault (see ADR 0002).
 *
 * It does not resolve which checklist owns an item ID: notes are parsed without `itemOwner`, and
 * occurrences are stored as the parser reports them. Deciding the owner of an ID that is listed in
 * two different checklists needs the base snapshot, which belongs to sync.
 */
export class ChecklistIndex {
  // Queries compute their answers from this map: simple, and there is nothing to keep consistent.
  private readonly notes = new Map<string, NoteEntry>()

  /** Replace everything known about one note. */
  setNote(path: string, mtime: number, parsed: ParseResult, ids: ReadonlySet<string>): void {
    this.notes.set(path, { mtime, parsed, ids })
  }

  /** Forget a note. No-op if unknown. */
  removeNote(path: string): void {
    this.notes.delete(path)
  }

  /**
   * Move a note's entry to a new path without re-reading. Overwrites `newPath`. Returns false
   * (and changes nothing) if `oldPath` is unknown.
   */
  renameNote(oldPath: string, newPath: string): boolean {
    const entry = this.notes.get(oldPath)
    if (!entry) {
      return false
    }
    this.notes.delete(oldPath)
    this.notes.set(newPath, entry)
    return true
  }

  /** One checklist, or undefined if no note has a copy of it. */
  getChecklist(id: string): IndexedChecklist | undefined {
    const found = this.foundCopies(id)
    return found.length === 0 ? undefined : toChecklist(id, found)
  }

  /** All checklists, sorted by ID (code point). */
  listChecklists(): readonly IndexedChecklist[] {
    const byId = new Map<string, FoundCopy[]>()
    for (const found of this.foundCopies()) {
      const group = byId.get(found.copy.id)
      if (group) {
        group.push(found)
      } else {
        byId.set(found.copy.id, [found])
      }
    }
    return Array.from(byId)
      .sort(([a], [b]) => compareCodePoints(a, b))
      .map(([id, copies]) => toChecklist(id, copies))
  }

  /** Copies of one checklist; empty array if unknown. Same order as `copies`. */
  locations(id: string): readonly CopyLocation[] {
    return this.foundCopies(id).map(({ location }) => location)
  }

  /** All occurrences of an item ID, sorted by path (code point), then range.start. */
  occurrences(itemId: string): readonly ItemOccurrence[] {
    return Array.from(this.notes)
      .flatMap(([path, entry]) => occurrencesIn(path, entry, itemId))
      .sort((a, b) => compareCodePoints(a.path, b.path) || a.range.start - b.range.start)
  }

  /** Every ck-/ci- ID seen in the vault, with prefix. Pass to `newItemId` / `newChecklistId`. */
  usedIds(): ReadonlySet<string> {
    return new Set(Array.from(this.notes.values()).flatMap(({ ids }) => Array.from(ids)))
  }

  /** Notes that contain any of these IDs (with prefix), sorted by path (code point). */
  pathsWith(ids: ReadonlySet<string>): readonly string[] {
    return Array.from(this.notes)
      .filter(([, entry]) => Array.from(entry.ids).some((id) => ids.has(id)))
      .map(([path]) => path)
      .sort(compareCodePoints)
  }

  /** Copies of one checklist, or of all, sorted by path (code point), then `idLine`. */
  private foundCopies(id?: string): FoundCopy[] {
    return Array.from(this.notes)
      .flatMap(([path, { mtime, parsed }]) =>
        parsed.checklists
          .filter((copy) => id === undefined || copy.id === id)
          .map((copy) => ({
            location: { path, mtime, listRange: copy.listRange, idLine: copy.idLine },
            copy,
          })),
      )
      .sort(
        (a, b) =>
          compareCodePoints(a.location.path, b.location.path) ||
          a.location.idLine - b.location.idLine,
      )
  }
}

/**
 * Order two strings by code point (ADR 0002), not by locale, so that every device gets the same
 * order. `<` alone compares UTF-16 code units, which puts U+10000 and above before U+E000-U+FFFF.
 */
export function compareCodePoints(a: string, b: string): number {
  // Both strings are equal up to `i`, so `i` is at the start of a code point in both.
  for (let i = 0; i < a.length && i < b.length; ) {
    const left = a.codePointAt(i) ?? 0
    const difference = left - (b.codePointAt(i) ?? 0)
    if (difference !== 0) {
      return difference
    }
    i += left > 0xffff ? 2 : 1
  }
  return a.length - b.length
}

/** `found` is not empty and is sorted as `foundCopies` returns it. */
function toChecklist(id: string, found: readonly FoundCopy[]): IndexedChecklist {
  // Only a strictly newer copy replaces the first one, so ties go by the sort order (ADR 0002).
  const { copy } = found.reduce((newest, other) =>
    other.location.mtime > newest.location.mtime ? other : newest,
  )
  return {
    id,
    content: { preamble: copy.preamble, items: copy.items.map(withoutRange) },
    copies: found.map(({ location }) => location),
  }
}

// Lists the fields: Oxlint rejects the unused binding of `({ range, ...rest }) => rest`.
function withoutRange({ id, depth, state, text, lines }: ChecklistItem): ChecklistItemContent {
  return { ...(id === undefined ? {} : { id }), depth, state, text, lines }
}

function occurrencesIn(
  path: string,
  { mtime, parsed }: NoteEntry,
  itemId: string,
): ItemOccurrence[] {
  const items = parsed.checklists.flatMap((copy) =>
    copy.items
      .filter((item) => item.id === itemId)
      .map(
        (item): ItemOccurrence => ({
          kind: 'item',
          path,
          mtime,
          range: item.range,
          checklistId: copy.id,
          content: toContent(item),
        }),
      ),
  )
  const mirrors = parsed.mirrors
    .filter((mirror) => mirror.id === itemId)
    .map(
      (mirror): ItemOccurrence => ({
        kind: 'mirror',
        path,
        mtime,
        range: mirror.range,
        ...(mirror.checklistId === undefined ? {} : { checklistId: mirror.checklistId }),
        content: toContent(mirror),
      }),
    )
  return [...items, ...mirrors]
}

function toContent({ state, text, lines }: ItemContent): ItemContent {
  return { state, text, lines }
}
