import type { BehindUpdate } from './behind.js'
import type { ItemContent } from './checklist_parser.js'
import type { WriteTarget } from './checklist_writer.js'
import {
  contentAt,
  type ItemBody,
  sameChecklist,
  sameItem,
  sameLines,
  sameStructure,
  structureOf,
} from './content_equality.js'
import { type NoteCopy, type Occurrence, occurrencesById, type ReadNote } from './read_note.js'
import { byPriority, isBodyChanged, mergeBody, mergeState, newestChange } from './state_merge.js'
import { mergeStructures, withoutItems } from './structure_merge.js'
import type { BaseChecklist, BaseItem, BehindNote, SyncBase } from './sync_base.js'

/** The checklist that holds an item in the base, if any. */
export type ItemOwner = (itemId: string) => string | undefined

/** What a merge decided. */
export interface Decision {
  /** What every note gets. */
  readonly target: WriteTarget
  /** The entries of the base that change, as they were before. */
  readonly old: BehindNote
  /** Items that are in no checklist any more. */
  readonly removedIds: ReadonlySet<string>
  readonly notices: ReadonlySet<string>
}

/** A note after its write. */
export interface WrittenNote {
  readonly note: ReadNote
  readonly isWritten: boolean
}

/** Look up owners in the base. The first checklist wins if two hold an item. */
export function itemOwnerIn({ checklists }: SyncBase): ItemOwner {
  const owners = new Map(
    Array.from(checklists)
      .reverse()
      .flatMap(([id, { items }]) => items.map((item): [string, string] => [item.id, id])),
  )
  return (itemId) => owners.get(itemId)
}

/** The items and checklists of a note that differ from the base, or are not in it. */
export function differentIds(
  base: SyncBase,
  itemOwner: ItemOwner,
  { copies, occurrences }: ReadNote,
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const { id, content, place } of occurrences) {
    const known = base.items.get(id)
    const expected = known && contentAt(known, place)
    if (!expected || !sameItem(content, expected)) {
      ids.add(id)
    }
    const owner = itemOwner(id)
    if (owner !== undefined && !(expected && sameItem(content, expected))) {
      // The lines of an item can change the depth of the items below it. Another copy may have
      // removed the item, which this edit must win over.
      ids.add(owner)
    }
  }
  for (const { id, checklist } of copies) {
    const known = base.checklists.get(id)
    if (!known || !sameChecklist(checklist, known)) {
      ids.add(id)
      const knownIds = new Set(known?.items.map((item) => item.id))
      for (const item of checklist.items.filter((added) => !knownIds.has(added.id))) {
        ids.add(item.id)
      }
    }
  }
  return ids
}

/** Items without an owner that copies of two different checklists add. */
export function contestedIds(
  base: SyncBase,
  itemOwner: ItemOwner,
  notes: readonly ReadNote[],
): ReadonlySet<string> {
  const claims = new Map<string, Set<string>>()
  for (const copy of notes.flatMap(({ copies }) => copies)) {
    const own = copy.own ?? base.checklists.get(copy.id)
    const ownIds = new Set(own?.items.map(({ id }) => id))
    for (const item of copy.items) {
      // A copy that fell behind can still hold an item that has moved to another checklist.
      const isClaimed = !ownIds.has(item.id) || isEdited(base, item)
      if (itemOwner(item.id) === undefined && isClaimed) {
        claims.set(item.id, (claims.get(item.id) ?? new Set()).add(copy.id))
      }
    }
  }
  return new Set(Array.from(claims).flatMap(([id, claimants]) => (claimants.size > 1 ? [id] : [])))
}

/** Merge what the notes hold against the base (ADR 0002, "Conflicts"). `ids` says what to merge. */
export function decide(
  base: SyncBase,
  itemOwner: ItemOwner,
  notes: readonly ReadNote[],
  ids: ReadonlySet<string>,
): Decision {
  const notices = new Set<string>()
  const merged = new Map<string, ItemContent>()
  for (const [id, occurrences] of occurrencesById(notes, ids)) {
    const content = mergeItem(base.items.get(id), occurrences, notices)
    if (content) {
      merged.set(id, content)
    }
  }
  const contents = new Map([...base.items, ...merged])
  const copies = notes.flatMap((note) => note.copies)
  const checklists = new Map<string, BaseChecklist>()
  for (const id of ids) {
    const checklist = mergeChecklist(
      { id, base, itemOwner, contents },
      copies.filter((copy) => copy.id === id),
      notices,
    )
    if (checklist) {
      checklists.set(id, checklist)
    }
  }
  // Copies may lack items that are not merged here.
  const listed = Array.from(checklists.values()).flatMap(({ items }) => items)
  const items = new Map([
    ...listed.flatMap(({ id }): Array<[string, ItemContent]> => {
      const content = contents.get(id)
      return content ? [[id, content]] : []
    }),
    ...merged,
  ])
  const listedIds = new Set(listed.map(({ id }) => id))
  const removed = Array.from(checklists.keys())
    .flatMap((id) => base.checklists.get(id)?.items ?? [])
    .filter(({ id }) => !listedIds.has(id))
  return {
    target: { items, checklists },
    old: {
      items: changedEntries(base.items, merged, sameItem),
      checklists: changedEntries(base.checklists, checklists, sameChecklist),
    },
    removedIds: new Set(removed.map(({ id }) => id)),
    notices,
  }
}

/** The base after a merge. The same object if nothing changes. */
export function withDecision(base: SyncBase, { target }: Decision): SyncBase {
  const items = newEntries(base.items, target.items, sameItem)
  const checklists = newEntries(base.checklists, target.checklists, sameChecklist)
  return items.size + checklists.size === 0
    ? base
    : {
        ...base,
        items: new Map([...base.items, ...items]),
        checklists: new Map([...base.checklists, ...checklists]),
      }
}

/** Which entries of a note lag behind the new base after a sync, and which are in step again. */
export function behindUpdate(
  path: string,
  { note, isWritten }: WrittenNote,
  { target, old }: Decision,
  known: BehindNote,
): BehindUpdate {
  const { broken, hidden } = note.skipped
  const isSkipped = (id: string): boolean => broken.has(id) || hidden.has(id)
  // Reversed, so that the highest line wins.
  const failedItems = [...note.occurrences].reverse().filter(({ id, content, place }) => {
    const wanted = target.items.get(id)
    return wanted && !isSkipped(id) && !sameItem(content, contentAt(wanted, place))
  })
  const failedCopies = [...note.copies].reverse().filter(({ id, checklist }) => {
    const wanted = target.checklists.get(id)
    return wanted && !isSkipped(id) && !sameChecklist(checklist, wanted)
  })
  const entries = [...known.items.keys(), ...known.checklists.keys()]
  return {
    path,
    added: filterNote(old, isSkipped),
    // The entry of a skipped line is about that line, so it stays.
    replaced: {
      items: new Map(isWritten ? [] : failedItems.map(({ id, content }) => [id, content])),
      checklists: new Map(
        isWritten ? [] : failedCopies.map(({ id, checklist }) => [id, checklist]),
      ),
    },
    // Whatever differed from the base was merged, so the rest of the note is in step.
    cleared: new Set(entries.filter((id) => !isSkipped(id))),
  }
}

/** The entries whose ID passes the test. */
export function filterNote(
  { items, checklists }: BehindNote,
  isWanted: (id: string) => boolean,
): BehindNote {
  return {
    items: new Map(Array.from(items).filter(([id]) => isWanted(id))),
    checklists: new Map(Array.from(checklists).filter(([id]) => isWanted(id))),
  }
}

function mergeItem(
  known: ItemContent | undefined,
  occurrences: readonly Occurrence[],
  notices: Set<string>,
): ItemContent | undefined {
  const state = mergeState(known?.state, occurrences)
  const body = mergeBody(known, occurrences)
  if (!state || !body) {
    return undefined
  }
  if (state.ambiguousIn !== undefined) {
    notices.add(itemNotice(state.ambiguousIn, `Kept "[${state.state}]".`))
  }
  if (body.ambiguousIn !== undefined) {
    notices.add(itemNotice(body.ambiguousIn, keptText(body.body, body.ambiguousIn, occurrences)))
  }
  return { state: state.state, text: body.body.text, lines: body.body.lines }
}

function itemNotice(path: string, kept: string): string {
  return `Two copies of an item in ${path} were changed differently. ${kept}`
}

function keptText({ text }: ItemBody, path: string, occurrences: readonly Occurrence[]): string {
  // The text says nothing if only the lines below it differ.
  const isTextDifferent = occurrences.some(
    (other) => other.path === path && other.content.text !== text,
  )
  return text !== '' && isTextDifferent ? `Kept "${text}".` : 'Kept the upper one.'
}

/** What the merge of one checklist needs besides its copies. */
interface ChecklistContext {
  readonly id: string
  readonly base: SyncBase
  readonly itemOwner: ItemOwner
  /** The merged content of every item. */
  readonly contents: ReadonlyMap<string, ItemContent>
}

function mergeChecklist(
  context: ChecklistContext,
  copies: readonly NoteCopy[],
  notices: Set<string>,
): BaseChecklist | undefined {
  const known = context.base.checklists.get(context.id)
  if (!known) {
    const newest = newestChange(copies, (a, b) => sameChecklist(a.checklist, b.checklist))
    if (newest?.ambiguousIn !== undefined) {
      notices.add(`Two copies of a checklist in ${newest.ambiguousIn} differ. Kept the upper one.`)
    }
    return newest && normalized(newest.winner.checklist, context.contents)
  }
  const changedPreambles = copies.filter(
    ({ checklist, own }) =>
      !sameLines(checklist.preamble, known.preamble) &&
      !(own && sameLines(checklist.preamble, own.preamble)),
  )
  const preamble = newestChange(changedPreambles, (a, b) =>
    sameLines(a.checklist.preamble, b.checklist.preamble),
  )
  if (preamble?.ambiguousIn !== undefined) {
    notices.add(
      `The lines above the first item of two copies in ${preamble.ambiguousIn} were changed differently. Kept the upper ones.`,
    )
  }
  return normalized(
    {
      preamble: preamble?.winner.checklist.preamble ?? known.preamble,
      items: mergeItems(context, known.items, copies),
    },
    context.contents,
  )
}

function mergeItems(
  { id: checklistId, base, itemOwner }: ChecklistContext,
  current: readonly BaseItem[],
  copies: readonly NoteCopy[],
): readonly BaseItem[] {
  return mergeStructures(
    current,
    [...copies]
      .sort(byPriority)
      .reverse()
      .map(({ checklist: { items: structure }, own, items }) => {
        // An item that another checklist holds by now is a mirror here, so the user did not remove
        // it from this copy.
        const foreign = own?.items.filter(
          ({ id }) => (itemOwner(id) ?? checklistId) !== checklistId,
        )
        const ownItems = own
          ? withoutItems(own.items, new Set(foreign?.map(({ id }) => id)))
          : current
        return {
          own: sameStructure(structure, current) ? structure : ownItems,
          structure,
          editedIds: new Set(items.filter((item) => isEdited(base, item)).map(({ id }) => id)),
        }
      }),
  )
}

/** With depths that the lines around the items allow, so that a write reads back the same. */
function normalized(
  { preamble, items }: BaseChecklist,
  contents: ReadonlyMap<string, ItemContent>,
): BaseChecklist {
  const placed = items.flatMap(({ id, depth }) => {
    const content = contents.get(id)
    // Without its content an item cannot be written.
    return content ? [{ id, depth, lines: content.lines }] : []
  })
  return { preamble, items: structureOf(preamble, placed) }
}

/** True if the user changed the state or text of this occurrence. */
function isEdited(base: SyncBase, occurrence: Occurrence): boolean {
  const known = base.items.get(occurrence.id)
  const isStateChanged = occurrence.state !== known?.state && occurrence.isBehind !== true
  return isStateChanged || isBodyChanged(known, occurrence)
}

/** The old values of the entries that get a new one. */
function changedEntries<T>(
  old: ReadonlyMap<string, T>,
  next: ReadonlyMap<string, T>,
  same: (a: T, b: T) => boolean,
): ReadonlyMap<string, T> {
  return new Map(
    Array.from(newEntries(old, next, same).keys()).flatMap((id): Array<[string, T]> => {
      const value = old.get(id)
      return value === undefined ? [] : [[id, value]]
    }),
  )
}

function newEntries<T>(
  old: ReadonlyMap<string, T>,
  next: ReadonlyMap<string, T>,
  same: (a: T, b: T) => boolean,
): ReadonlyMap<string, T> {
  return new Map(
    Array.from(next).filter(([id, value]) => {
      const known = old.get(id)
      return known === undefined || !same(known, value)
    }),
  )
}
