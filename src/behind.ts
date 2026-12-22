import { classifyLines, splitNote } from './note_lines.js'
import type { ItemLine } from './state_writer.js'
import type { SyncBase } from './sync_base.js'

// A copy that sync cannot read or write keeps an old state while the base moves on. Compared with
// the new base, that old state would look like a change by the user and roll back every other copy.
// `SyncBase.behind` remembers a state of such a note that is not a change: the base state it was
// last in step with or, after a failed write, the state that the merge has already considered.

// A block ID stands at the start of a line or after a space. That leaves out links to an item, such
// as `[[Note#^ci-abc]]`.
const ITEM_BLOCK_ID = /(?:^|[ \t])\^(ci-[A-Za-z0-9-]+)/g

/** What one sync found out about a note that lags behind, or no longer does. */
export interface BehindUpdate {
  readonly path: string
  /** By item ID: the base state before this sync. Entries that exist already are kept. */
  readonly added: ReadonlyMap<string, string>
  /** By item ID: a state that was merged but could not be replaced. Existing entries go. */
  readonly replaced: ReadonlyMap<string, string>
  /** Items that are in step again. */
  readonly cleared: ReadonlySet<string>
}

/** Items with an ID in a note on lines that sync cannot use. No ID is in both sets. */
export interface SkippedItems {
  /** On a line of the text that is not a healthy list item or mirror of the item. */
  readonly broken: ReadonlySet<string>
  /**
   * Only in code blocks or frontmatter. That can be a real copy: while the user types a fence, the
   * whole note below it is code. It can also be an example, so a healthy line of the item in the
   * same note makes these lines irrelevant.
   */
  readonly hidden: ReadonlySet<string>
}

/**
 * Find the items sync has to skip. `healthy` holds the note's healthy lines. An ID also counts
 * with other text after it, as in `^ci-abc!` or `^ci-abc more`: that copy is skipped too.
 */
export function skippedItems(markdown: string, healthy: readonly ItemLine[]): SkippedItems {
  const { lines } = splitNote(markdown)
  const idByLine = new Map(healthy.map(({ id, line }) => [line, id]))
  const broken = new Set<string>()
  const ignored = new Set<string>()
  for (const [line, { kind }] of classifyLines(lines).entries()) {
    for (const [, id] of (lines[line] ?? '').matchAll(ITEM_BLOCK_ID)) {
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

/** Apply the updates. Returns the same base if nothing changes. */
export function withBehind(base: SyncBase, updates: readonly BehindUpdate[]): SyncBase {
  const behind = new Map(base.behind)
  let isChanged = false
  for (const { path, added, replaced, cleared } of updates) {
    const old = behind.get(path) ?? new Map<string, string>()
    const kept = Array.from(old).filter(([id]) => !cleared.has(id))
    // Old entries win over added ones: the oldest state is the one the note still has.
    const next = new Map([...added, ...kept, ...replaced])
    if (next.size !== old.size || Array.from(next).some(([id, state]) => old.get(id) !== state)) {
      isChanged = true
      behind.set(path, next)
      if (next.size === 0) {
        behind.delete(path)
      }
    }
  }
  return isChanged ? { ...base, behind } : base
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
