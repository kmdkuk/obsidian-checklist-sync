import { isChecklistId, isItemId } from './block_id.js'
import type { BodyLine, ItemContent } from './checklist_parser.js'

/** An item's place in a checklist. The order in `BaseChecklist.items` is the document order. */
export interface BaseItem {
  /** `ci-...` */
  readonly id: string
  /** Nesting level in the checklist, 0 = top. */
  readonly depth: number
}

/** Structure of one checklist as last synced. */
export interface BaseChecklist {
  readonly preamble: readonly BodyLine[]
  readonly items: readonly BaseItem[]
}

/** What a note that sync could not bring up to date was last in step with (see behind.ts). */
export interface BehindNote {
  /** By item ID. */
  readonly items: ReadonlyMap<string, ItemContent>
  /** By checklist ID. */
  readonly checklists: ReadonlyMap<string, BaseChecklist>
}

/** A checklist as in a note, where new items have no ID yet. */
interface ChecklistStructure {
  readonly preamble: readonly BodyLine[]
  readonly items: ReadonlyArray<Partial<BaseItem> & Pick<BaseItem, 'depth'>>
}

/**
 * The base snapshot: what was last synced (see ADR 0002). Merges compare the notes with it. It is
 * only a cache: without it, merges use the newest copy.
 */
export interface SyncBase {
  /** By checklist ID, `ck-...`. */
  readonly checklists: ReadonlyMap<string, BaseChecklist>
  /** By item ID, `ci-...`. */
  readonly items: ReadonlyMap<string, ItemContent>
  /**
   * Notes that sync could not bring up to date, by path. What they hold here does not count as a
   * change in that note (see behind.ts). Most notes have no entry.
   */
  readonly behind: ReadonlyMap<string, BehindNote>
}

/** The base of a vault that was never synced. */
export const EMPTY_BASE: SyncBase = {
  checklists: new Map(),
  items: new Map(),
  behind: new Map(),
}

/** Base from saved data. Never throws: entries that are missing or invalid are dropped. */
export function baseFromData(data: unknown): SyncBase {
  if (!isRecord(data)) {
    return EMPTY_BASE
  }
  return {
    checklists: validEntries(data['checklists'], isChecklistId, toBaseChecklist),
    items: validEntries(data['items'], isItemId, toItemContent),
    behind: validEntries(data['behind'], (path) => path !== '', toBehindNote),
  }
}

/** The base as plain JSON data, the inverse of `baseFromData`. */
export function baseToData(base: SyncBase): unknown {
  return {
    checklists: Object.fromEntries(base.checklists),
    items: Object.fromEntries(base.items),
    behind: Object.fromEntries(
      Array.from(base.behind, ([path, { items, checklists }]) => [
        path,
        { items: Object.fromEntries(items), checklists: Object.fromEntries(checklists) },
      ]),
    ),
  }
}

/** Add or replace items. Returns the same base if there are none. */
export function withItems(base: SyncBase, items: ReadonlyMap<string, ItemContent>): SyncBase {
  return items.size === 0 ? base : { ...base, items: new Map([...base.items, ...items]) }
}

/**
 * Add or replace checklists. Items without an ID are left out. Returns the same base if there are
 * none.
 */
export function withChecklists(
  base: SyncBase,
  checklists: ReadonlyMap<string, ChecklistStructure>,
): SyncBase {
  if (checklists.size === 0) {
    return base
  }
  const added = Array.from(checklists, ([id, content]): [string, BaseChecklist] => [
    id,
    {
      preamble: content.preamble,
      items: content.items.flatMap((item) =>
        item.id === undefined ? [] : [{ id: item.id, depth: item.depth }],
      ),
    },
  ])
  return { ...base, checklists: new Map([...base.checklists, ...added]) }
}

/**
 * Drop the entries whose ID (with prefix) is not in `usedIds` or whose path is not in `paths`. Same
 * base if all are used.
 */
export function prunedBase(
  base: SyncBase,
  usedIds: ReadonlySet<string>,
  paths: ReadonlySet<string>,
): SyncBase {
  const checklists = usedEntries(base.checklists, usedIds)
  const items = usedEntries(base.items, usedIds)
  const behind = new Map(
    Array.from(base.behind)
      .filter(([path]) => paths.has(path))
      .map(([path, note]): [string, BehindNote] => [
        path,
        {
          items: usedEntries(note.items, usedIds),
          checklists: usedEntries(note.checklists, usedIds),
        },
      ])
      .filter(([, note]) => note.items.size + note.checklists.size > 0),
  )
  return checklists.size === base.checklists.size &&
    items.size === base.items.size &&
    behindCount(behind) === behindCount(base.behind)
    ? base
    : { checklists, items, behind }
}

function usedEntries<T>(
  entries: ReadonlyMap<string, T>,
  usedIds: ReadonlySet<string>,
): ReadonlyMap<string, T> {
  return new Map(Array.from(entries).filter(([id]) => usedIds.has(id)))
}

function behindCount(behind: SyncBase['behind']): number {
  return Array.from(behind.values()).reduce(
    (sum, { items, checklists }) => sum + items.size + checklists.size,
    0,
  )
}

function validEntries<T>(
  data: unknown,
  isKey: (key: string) => boolean,
  parse: (value: unknown) => T | undefined,
): ReadonlyMap<string, T> {
  const entries = new Map<string, T>()
  for (const [id, value] of Object.entries(isRecord(data) ? data : {})) {
    const parsed = isKey(id) ? parse(value) : undefined
    if (parsed !== undefined) {
      entries.set(id, parsed)
    }
  }
  return entries
}

function toBehindNote(value: unknown): BehindNote | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const items = validEntries(value['items'], isItemId, toItemContent)
  const checklists = validEntries(value['checklists'], isChecklistId, toBaseChecklist)
  return items.size + checklists.size === 0 ? undefined : { items, checklists }
}

/** A state is one code point, as in the parser. */
function isState(value: unknown): value is string {
  return typeof value === 'string' && /^.$/su.test(value)
}

function toBaseChecklist(value: unknown): BaseChecklist | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const preamble = parseAll(value['preamble'], toBodyLine)
  const items = parseAll(value['items'], toBaseItem)
  return preamble && items ? { preamble, items } : undefined
}

function toItemContent(value: unknown): ItemContent | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const { state, text } = value
  const lines = parseAll(value['lines'], toBodyLine)
  if (!isState(state) || typeof text !== 'string' || !lines) {
    return undefined
  }
  return { state, text, lines }
}

function toBodyLine(value: unknown): BodyLine | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const { kind, depth, text } = value
  // The depth is relative to the task line, so it can be negative.
  return (kind === 'bullet' || kind === 'text') && isInteger(depth) && typeof text === 'string'
    ? { kind, depth, text }
    : undefined
}

function toBaseItem(value: unknown): BaseItem | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const { id, depth } = value
  return typeof id === 'string' && isItemId(id) && isInteger(depth) && depth >= 0
    ? { id, depth }
    : undefined
}

/** Every element parsed, or undefined if the value is not an array or any element is invalid. */
function parseAll<T>(
  value: unknown,
  parse: (element: unknown) => T | undefined,
): readonly T[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const parsed = value.map(parse).filter((element) => element !== undefined)
  return parsed.length === value.length ? parsed : undefined
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
