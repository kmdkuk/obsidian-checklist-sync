import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ItemContent, parseNote } from './checklist_parser.js'
import { checklistOf, contentAt, MIRROR, sameLines } from './content_equality.js'
import { COPIES, OTHER_COPIES, type RandomVault, runHistories } from './random_vault_fixture.js'
import type { ItemOwner } from './sync_decision.js'

// Set these for a longer search, or to repeat a failure.
const RUNS = Number(process.env['RANDOM_RUNS'] ?? 25)
const FIRST_SEED = Number(process.env['RANDOM_SEED'] ?? 1)

const run = async (step: (vault: RandomVault) => Promise<void>): Promise<void> =>
  runHistories({ runs: RUNS, firstSeed: FIRST_SEED }, step)

/** What to read from a note. */
interface View {
  readonly itemOwner: ItemOwner
  /** Only this copy, if the note has several. */
  readonly copy?: number | undefined
  readonly mirrorItems?: ReadonlyMap<string, ItemContent>
  readonly hasDepths?: boolean
}

/**
 * The note as the user sees it: without IDs and without the format. A mirror without lines counts
 * as having those in `mirrorItems`, because sync adds them.
 */
function visible(text: string, { itemOwner, copy, mirrorItems, hasDepths = true }: View): unknown {
  const { checklists, mirrors } = parseNote(text, { itemOwner })
  const withLines = <T extends ItemContent & { readonly id?: string }>(item: T): T => {
    const known = item.lines.length === 0 && mirrorItems?.get(item.id ?? '')
    return known ? { ...item, lines: contentAt(known, MIRROR).lines } : item
  }
  return {
    lists: checklists
      .filter((_, i) => copy === undefined || i === copy)
      .map((list) => ({
        preamble: checklistOf(list).preamble,
        items: list.items.map((item) => ({
          depth: hasDepths ? item.depth : undefined,
          ...contentAt(item, { kind: 'item', depth: item.depth }),
        })),
      })),
    mirrors: mirrors.map((mirror) => contentAt(withLines(mirror), MIRROR)),
  }
}

/** An item of a copy, with its depth there. */
type Listed = ItemContent & { readonly depth: number }

/** The fields of an item that merge on their own. */
const FIELDS = ['state', 'text', 'lines'] as const

/** The items of one copy, by ID. */
function contents(text: string, itemOwner: ItemOwner, copy = 0): ReadonlyMap<string, Listed> {
  const items = parseNote(text, { itemOwner }).checklists[copy]?.items ?? []
  return new Map(items.flatMap((item) => (item.id === undefined ? [] : [[item.id, item]])))
}

/** The fields that the user changed in a copy. The depth of an item limits those of its lines. */
function changedFields(item: Listed, old: ItemContent): ReadonlySet<keyof ItemContent> {
  const place = { kind: 'item', depth: item.depth } as const
  const [now, before] = [contentAt(item, place), contentAt(old, place)]
  return new Set(
    FIELDS.filter((field) =>
      field === 'lines' ? !sameLines(now.lines, before.lines) : now[field] !== before[field],
    ),
  )
}

/** The fields without the depths of the lines, which also depend on the items around them. */
function plain(items: ReadonlyMap<string, ItemContent>): ReadonlyMap<string, unknown> {
  return new Map(
    Array.from(items, ([id, { state, text, lines }]) => [
      id,
      { state, text, lines: lines.map((line) => line.text) },
    ]),
  )
}

/** The versions of a list around the time that one copy of it was broken. */
interface Versions {
  /** What the copy was in step with before. */
  readonly start: ReadonlyMap<string, ItemContent>
  /** The copy after the user fixed it. That is the newest edit. */
  readonly mine: ReadonlyMap<string, Listed>
  readonly others: ReadonlyMap<string, Listed>
  /** The content that sync knows of. */
  readonly known: ReadonlyMap<string, ItemContent>
  /**
   * Items in a part above a split that has no item of the checklist any more. They are mirrors, so
   * sync kept them up to date, and the text from before the split is a change.
   */
  readonly mirrored: ReadonlySet<string>
}

/** What all copies must become. `result` only says which ID the new items got. */
function mergedItems(
  { start, mine, others, known, mirrored }: Versions,
  result: ReadonlyMap<string, Listed>,
): ReadonlyMap<string, ItemContent> {
  const merged = (id: string): ItemContent | undefined => {
    const [old, own, other] = [start.get(id), mine.get(id), others.get(id)]
    if (!old) {
      return own ?? other ?? result.get(id)
    }
    if (!own) {
      // Removed in the copy, and nobody edited it since.
      return undefined
    }
    const changed = changedFields(own, (mirrored.has(id) ? known.get(id) : undefined) ?? old)
    const withChanges = (mineNow: Listed, rest: ItemContent): ItemContent => ({
      state: changed.has('state') ? mineNow.state : rest.state,
      text: changed.has('text') ? mineNow.text : rest.text,
      lines: changed.has('lines') ? mineNow.lines : rest.lines,
    })
    if (!other) {
      // The edit wins over a removal, unless sync knows that content from elsewhere.
      const base = known.get(id)
      const isEdited = changed.size > 0 && (!base || changedFields(own, base).size > 0)
      return isEdited ? withChanges(own, base ?? own) : undefined
    }
    return withChanges(own, other)
  }
  const ids = new Set([...others.keys(), ...mine.keys(), ...result.keys()])
  const items = new Map(
    Array.from(ids).flatMap((id): Array<[string, ItemContent]> => {
      const item = merged(id)
      return item ? [[id, item]] : []
    }),
  )
  // Sync never removes the last item: then the others keep theirs.
  return items.size === 0 ? others : items
}

/** Ways to make a copy one that sync cannot use. They return the same text if they cannot. */
const BREAKS: ReadonlyArray<(text: string) => string> = [
  (text) => text.replace('\n\n^ck-a', '\n- [ ] broken ^ci-bad_\n\n^ck-a'),
  (text) => `\`\`\`\n${text}`,
  (text) => splitBefore(text, 1),
  (text) => splitBefore(splitBefore(text, 1), 2),
]

/** Put text above the item with this index, at the top level. */
function splitBefore(text: string, index: number): string {
  const lines = text.split('\n')
  const items = lines.flatMap((line, i) => (/^\S+ \[.\] .*\^ci-/u.test(line) ? [i] : []))
  const at = items[index]
  return at === undefined ? text : lines.toSpliced(at, 0, '', `split ${index}`, '').join('\n')
}

/** The items with an ID of the user. */
function localItems(text: string): readonly string[] {
  return text.match(/\[.\] .*\^todo$/gmu) ?? []
}

/** IDs of the tasks in a text. */
function idsIn(text: string): ReadonlySet<string> {
  return new Set(Array.from(text.matchAll(/\^(ci-\S+)/g), (match) => match[1] ?? ''))
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('StateSync with random edits', () => {
  it('keeps a change of one note as it is, and gives it to every other note', async () => {
    await run(async (vault) => {
      const path = vault.random.pick([...COPIES, 'm.md'])
      const mirrorItems = new Map(vault.baseItems())
      const itemOwner = vault.itemOwner()
      const { text, copy } = vault.edit(path)
      // Lines that sync adds to a mirror in a copy can move the items nested under it.
      const hasDepths = !parseNote(text, { itemOwner }).mirrors.some(
        ({ id, checklistId, lines }) =>
          checklistId !== undefined &&
          lines.length === 0 &&
          (mirrorItems.get(id)?.lines.length ?? 0) > 0,
      )

      await vault.syncNotes([path])

      const itemOwnerNow = vault.itemOwner()
      expect(visible(vault.text(path), { itemOwner: itemOwnerNow, copy, hasDepths })).toEqual(
        visible(text, { itemOwner, copy, mirrorItems, hasDepths }),
      )
      expect(await vault.problems()).toEqual([])
    })
  })

  it('brings notes together that changed at the same time, and loses nothing', async () => {
    await run(async (vault) => {
      const itemOwner = vault.itemOwner()
      const old = new Map(vault.baseItems())
      const before = vault.itemIds()
      const paths = [...COPIES, 'm.md'].filter(() => vault.random.below(3) > 0)
      vault.isClockStopped = vault.random.below(3) === 0
      const edited = paths.map((path) => ({ path, ...vault.edit(path) }))
      vault.isClockStopped = false
      const copies = edited.filter(({ path }) => path !== 'm.md')
      const isKept = (id: string): boolean =>
        copies.every(({ text, copy = 0 }) => contents(text, itemOwner, copy).has(id))
      // An edit wins over a removal in another copy.
      const changed = copies.flatMap(({ text, copy = 0 }) =>
        Array.from(contents(text, itemOwner, copy))
          .filter(([id, content]) => {
            const known = old.get(id)
            return known && before.includes(id) && changedFields(content, known).size > 0
          })
          .map(([id]) => id),
      )

      await vault.syncNotes(paths)

      expect(vault.itemIds()).toEqual(
        expect.arrayContaining([...before.filter(isKept), ...changed]),
      )
      for (const text of edited.flatMap((note) => note.text.match(/\[ \] t\d+$/gm) ?? [])) {
        // A new item is in every copy.
        for (const path of COPIES) {
          expect(vault.text(path)).toContain(text)
        }
      }
      for (const { path, text } of edited) {
        // An item with an ID of the user is only in its own copy.
        expect(localItems(vault.text(path))).toEqual(localItems(text))
      }
      expect(await vault.problems()).toEqual([])
    })
  })

  it('completes a move to another checklist, whichever note syncs first', async () => {
    await run(async (vault) => {
      const [[source, sources], [target, targets]] = vault.random.pick([
        [
          ['ck-a', COPIES],
          ['ck-b', OTHER_COPIES],
        ],
        [
          ['ck-b', OTHER_COPIES],
          ['ck-a', COPIES],
        ],
      ] as const)
      // `M` also has a mirror in a copy, which would keep it in that checklist.
      const movable = vault.itemIds(source).filter((id) => id !== 'ci-m')
      if (vault.itemIds(source).length < 2 || movable.length === 0) {
        return
      }
      const id = vault.random.pick(movable)
      const from = vault.random.pick(sources)
      const to = vault.random.pick(targets)
      vault.moveItem(from, to, id)

      await vault.syncNotes(vault.random.below(2) === 0 ? [from, to] : [to, from])

      expect(vault.itemIds(source)).not.toContain(id)
      expect(vault.itemIds(target)).toContain(id)
      expect(await vault.problems()).toEqual([])
    })
  })

  it('merges a copy that was broken for a while field by field', async () => {
    await run(async (vault) => {
      const [broken, other] = vault.random.pick([
        ['a.md', 'b.md'],
        ['b.md', 'c.md'],
        ['c.md', 'a.md'],
      ] as const)
      const breakNote = vault.random.pick(BREAKS)
      const itemOwner = vault.itemOwner()
      const listed = contents(vault.text(broken), itemOwner)
      const start = new Map(vault.baseItems().filter(([id]) => listed.has(id)))
      const isEditedEarly = vault.random.below(2) === 0
      const early = isEditedEarly ? vault.edit(broken).text : vault.text(broken)
      const text = breakNote(early)
      if (text === early) {
        await vault.syncNotes([broken])
        return
      }
      vault.set(broken, text, 'break')
      await vault.syncNotes([broken])
      vault.edit(other)
      await vault.syncNotes([other])
      vault.edit(other)
      await vault.syncNotes([other])
      // No part with an item of the checklist syncs while there is one above the split. When all of
      // those are gone elsewhere, the rest is a healthy copy, and joining the list is a change.
      const owned = vault.itemIds()
      const hasOwned = (part: string): boolean => owned.some((id) => idsIn(part).has(id))
      const parts = text.split(/(?=^split )/m)
      const isHealed = parts.length > 1 && !parts.slice(0, -1).some(hasOwned)
      const mirrored = idsIn(
        parts
          .slice(0, -1)
          .filter((part) => !hasOwned(part))
          .join(''),
      )
      const left = vault.text(broken)
      expect(isHealed ? [] : parts.filter(hasOwned).filter((part) => !left.includes(part))).toEqual(
        [],
      )
      const others = contents(vault.text(other), vault.itemOwner())
      const known = new Map(vault.baseItems())

      const fixed = vault.random.below(2) === 0 ? vault.edit(broken, early).text : early
      vault.set(broken, fixed, 'fix')
      const mine = contents(fixed, itemOwner)
      await vault.syncNotes([broken])

      const result = contents(vault.text(other), vault.itemOwner())
      const expected = isHealed
        ? result
        : mergedItems({ start, mine, others, known, mirrored }, result)
      expect(plain(result)).toEqual(plain(expected))
      expect(await vault.problems()).toEqual([])
    })
  })

  it('rolls nothing back when a write failed', async () => {
    await run(async (vault) => {
      const [failing, other] = vault.random.pick([
        ['a.md', 'b.md'],
        ['b.md', 'm.md'],
        ['m.md', 'c.md'],
      ] as const)
      vault.failWrites(failing, true)
      vault.edit(other)
      await vault.syncNotes([other])
      vault.edit(other)
      await vault.syncNotes([other])
      const expected = visible(vault.text(other), { itemOwner: vault.itemOwner() })
      vault.failWrites(failing, false)

      await vault.syncNotes([failing])

      expect(visible(vault.text(other), { itemOwner: vault.itemOwner() })).toEqual(expected)
      expect(await vault.problems()).toEqual([])
    })
  })
})
