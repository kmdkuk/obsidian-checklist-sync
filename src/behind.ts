import type { ItemContent, ParseResult } from './checklist_parser.js'
import { sameChecklist, sameItem } from './content_equality.js'
import { classifyLines, splitNote } from './note_lines.js'
import type { BehindNote, SyncBase } from './sync_base.js'

// A copy that sync cannot read or write keeps old content while the base moves on. Compared with
// the new base, that old content would look like a change by the user and roll back every other
// copy: an item added elsewhere would count as removed here. `SyncBase.behind` remembers content of
// such a note that is not a change: what the base held when the note was last in step or, after a
// failed write, what the merge has already considered.

// A block ID stands at the start of a line or after a space. That leaves out links to an item, such
// as `[[Note#^ci-abc]]`.
const SYNC_BLOCK_ID = /(?:^|[ \t])\^(c[ik]-[A-Za-z0-9-]+)/g

/** A note for which nothing is remembered. */
export const NOT_BEHIND: BehindNote = { items: new Map(), checklists: new Map() }

/** What one sync found out about a note that lags behind, or no longer does. */
export interface BehindUpdate {
  readonly path: string
  /** What the base held before this sync. Entries that exist already are kept. */
  readonly added: BehindNote
  /** What was merged but could not be replaced. Existing entries go. */
  readonly replaced: BehindNote
  /** Items and checklists that are in step again. */
  readonly cleared: ReadonlySet<string>
}

/** Items and checklists with an ID in a note on lines that sync cannot use. No ID is in both sets. */
export interface SkippedIds {
  /** On a line of the text that is not a healthy list item, mirror or checklist ID line. */
  readonly broken: ReadonlySet<string>
  /**
   * Only in code blocks or frontmatter. That can be a real copy: while the user types a fence, the
   * whole note below it is code. It can also be an example, so a healthy line with the ID in the
   * same note makes these lines irrelevant.
   */
  readonly hidden: ReadonlySet<string>
}

/**
 * Find the items and checklists sync has to skip. `parsed` is the note as sync reads it. An ID also
 * counts with other text after it, as in `^ci-abc!` or `^ci-abc more`: that copy is skipped too.
 */
export function skippedIds(markdown: string, parsed: ParseResult): SkippedIds {
  const { lines } = splitNote(markdown)
  const idByLine = new Map([
    ...itemLines(parsed).map(({ id, line }): [number, string] => [line, id]),
    ...parsed.checklists.map(({ id, idLine }): [number, string] => [idLine, id]),
  ])
  const broken = new Set<string>()
  const ignored = new Set<string>()
  for (const [line, { kind }] of classifyLines(lines).entries()) {
    for (const [, id] of (lines[line] ?? '').matchAll(SYNC_BLOCK_ID)) {
      if (id !== undefined && id !== idByLine.get(line)) {
        const found = kind === 'ignored' ? ignored : broken
        found.add(id)
      }
    }
  }
  const usable = new Set(idByLine.values())
  const hidden = Array.from(ignored).filter((id) => !usable.has(id) && !broken.has(id))
  return { broken, hidden: new Set(hidden) }
}

/** One line with an item ID: a list item or a mirror. */
export interface ItemLine {
  /** `ci-...` */
  readonly id: string
  /** 0-based task line. */
  readonly line: number
  readonly content: ItemContent
}

/** Every healthy list item and mirror with an ID, in document order. */
export function itemLines({ checklists, mirrors }: ParseResult): readonly ItemLine[] {
  return [...checklists.flatMap(({ items }) => items), ...mirrors]
    .flatMap(({ id, range, state, text, lines }) =>
      id === undefined ? [] : [{ id, line: range.start, content: { state, text, lines } }],
    )
    .sort((a, b) => a.line - b.line)
}

/** Apply the updates. Returns the same base if nothing changes. */
export function withBehind(base: SyncBase, updates: readonly BehindUpdate[]): SyncBase {
  const behind = new Map(base.behind)
  let isChanged = false
  for (const { path, added, replaced, cleared } of updates) {
    const old = behind.get(path) ?? NOT_BEHIND
    const next = {
      items: updated(old.items, added.items, replaced.items, cleared),
      checklists: updated(old.checklists, added.checklists, replaced.checklists, cleared),
    }
    if (
      !sameEntries(old.items, next.items, sameItem) ||
      !sameEntries(old.checklists, next.checklists, sameChecklist)
    ) {
      isChanged = true
      behind.set(path, next)
      if (next.items.size + next.checklists.size === 0) {
        behind.delete(path)
      }
    }
  }
  return isChanged ? { ...base, behind } : base
}

function updated<T>(
  old: ReadonlyMap<string, T>,
  added: ReadonlyMap<string, T>,
  replaced: ReadonlyMap<string, T>,
  cleared: ReadonlySet<string>,
): ReadonlyMap<string, T> {
  const kept = Array.from(old).filter(([id]) => !cleared.has(id))
  // Old entries win over added ones: the oldest content is what the note still has.
  return new Map([...added, ...kept, ...replaced])
}

function sameEntries<T>(
  a: ReadonlyMap<string, T>,
  b: ReadonlyMap<string, T>,
  same: (left: T, right: T) => boolean,
): boolean {
  return (
    a.size === b.size &&
    Array.from(a).every(([id, left]) => {
      const right = b.get(id)
      return right !== undefined && same(left, right)
    })
  )
}

/** Move the entries of a renamed note, or drop them if there is no new path. */
export function withMovedNote(base: SyncBase, path: string, newPath?: string): SyncBase {
  const entries = base.behind.get(path)
  if (!entries) {
    return base
  }
  const behind = new Map(base.behind)
  behind.delete(path)
  if (newPath !== undefined) {
    behind.set(newPath, entries)
  }
  return { ...base, behind }
}
