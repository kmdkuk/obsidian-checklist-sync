import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ItemContent, parseNote } from './checklist_parser.js'
import { checklistOf, contentAt, MIRROR, sameChecklist, sameItem } from './content_equality.js'
import { type RandomEdit, randomCopyEdit, randomMirrorEdit } from './random_edits_fixture.js'
import { type SeededRandom, seededRandom } from './random_fixture.js'
import type { StateSync } from './state_sync.js'
import { type FakeIo, synced } from './state_sync_fixture.js'
import { itemOwnerIn } from './sync_decision.js'

// Set these for a longer search, or to repeat a failure.
const RUNS = Number(process.env['RANDOM_RUNS'] ?? 25)
const FIRST_SEED = Number(process.env['RANDOM_SEED'] ?? 1)
const STEPS = 12

// Different formats, a mirror of another checklist and a task of its own in the copies.
const NOTES = {
  'a.md':
    '# A\n\n- intro\n- [ ] A ^ci-a\n  - note\n  - [ ] B ^ci-b\n- [ ] C ^ci-c\n- [ ] D ^ci-d\n\n^ck-a\n',
  'b.md':
    '3. intro\n4. [ ] A ^ci-a\n    1. note\n    2. [ ] B ^ci-b\n       - [ ] M ^ci-m\n5. [ ] C ^ci-c\n6. [ ] D ^ci-d\n\n^ck-a\n',
  'c.md':
    '* intro\n* [ ] A ^ci-a\n\t* note\n\t* [ ] B ^ci-b\n* [ ] mine ^todo\n* [ ] C ^ci-c\n* [ ] D ^ci-d\n\n^ck-a',
  'm.md': '- [ ] A ^ci-a\n  - note\n\n- [ ] M ^ci-m\n\ntext\n\n- [ ] C ^ci-c\n',
  'o.md': '- [ ] M ^ci-m\n- [ ] N ^ci-n\n\n^ck-b\n',
  'p.md': '1. [ ] M ^ci-m\n2. [ ] N ^ci-n\n\n^ck-b\n',
}
const COPIES = ['a.md', 'b.md', 'c.md']
const OTHER_COPIES = ['o.md', 'p.md']
const BROKEN_LINE = '- [ ] broken ^ci-bad_\n'

/** One vault with its random history. */
class RandomVault {
  readonly steps: string[] = []
  readonly random: SeededRandom
  private readonly io: FakeIo
  private readonly sync: StateSync
  private clock = 1000
  private texts = 0

  constructor(random: SeededRandom, { io, sync }: { io: FakeIo; sync: StateSync }) {
    this.random = random
    this.io = io
    this.sync = sync
  }

  text(path: string): string {
    return this.io.text(path) ?? ''
  }

  /** Edit a note without syncing it. */
  edit(path: string): RandomEdit {
    const newText = (): string => `t${this.texts++}`
    const itemOwner = itemOwnerIn(this.sync.base)
    const edit = COPIES.includes(path)
      ? randomCopyEdit(this.text(path), this.random, newText, { itemOwner })
      : randomMirrorEdit(this.text(path), this.random, newText)
    this.set(path, edit.text, edit.name)
    return edit
  }

  set(path: string, text: string, name: string): void {
    this.steps.push(`${name} in ${path}:\n${text}`)
    this.io.set(path, text, this.clock++)
  }

  async syncNotes(paths: readonly string[]): Promise<void> {
    await Promise.all(paths.map((path) => this.sync.noteChanged(path)))
    this.steps.push(`synced ${paths.join(', ')}`)
  }

  failWrites(path: string, isFailing: boolean): void {
    this.steps.push(`${isFailing ? 'start' : 'stop'} failing writes to ${path}`)
    if (isFailing) {
      this.io.failingWrites.add(path)
    } else {
      this.io.failingWrites.delete(path)
    }
  }

  /** Every place in a note that is not what the base says. */
  differences(path: string): readonly string[] {
    const { base } = this.sync
    const { checklists, mirrors, diagnostics } = parseNote(this.text(path), {
      itemOwner: itemOwnerIn(base),
    })
    return [
      ...diagnostics.map(({ code }) => `${path}: ${code}`),
      ...checklists.flatMap((copy) => {
        const known = base.checklists.get(copy.id)
        return known && sameChecklist(checklistOf(copy), known) ? [] : [`${path}: ${copy.id}`]
      }),
      ...[
        ...checklists.flatMap(({ items }) =>
          items.map((item) => ({ item, place: { kind: 'item', depth: item.depth } as const })),
        ),
        ...mirrors.map((item) => ({ item, place: MIRROR })),
      ].flatMap(({ item, place }) => {
        const known = item.id === undefined ? item : base.items.get(item.id)
        return known && sameItem(contentAt(item, place), contentAt(known, place))
          ? []
          : [`${path}: ${item.id}`]
      }),
    ]
  }

  /** What is not in sync, and what another sync still finds to do. */
  async problems(): Promise<readonly string[]> {
    const paths = Object.keys(NOTES)
    const different = paths.flatMap((path) => this.differences(path))
    this.io.writes.length = 0
    this.io.saved.length = 0
    await this.syncNotes(paths)
    await this.sync.syncAll()
    // Edits removed items, so the last sync may drop them from the base. That is no change.
    const changed = this.io.saved.filter(({ checklists }) => checklists.size === 0)
    const behind = Array.from(this.sync.base.behind.keys(), (path) => `${path} is behind`)
    return [
      ...different,
      ...this.io.writes.map((path) => `${path} was written again`),
      ...changed.map(() => 'the base lost its checklists'),
      ...behind,
    ]
  }

  /** The content of every item, by ID. */
  baseItems(): ReadonlyArray<readonly [string, ItemContent]> {
    return Array.from(this.sync.base.items)
  }

  /** The IDs of the items in a checklist. */
  itemIds(checklistId = 'ck-a'): readonly string[] {
    return this.sync.base.checklists.get(checklistId)?.items.map(({ id }) => id) ?? []
  }

  /** Move an item line from one note to the top of the list in another. */
  moveItem(from: string, to: string, id: string): void {
    const lines = this.text(from).split('\n')
    const at = lines.findIndex((line) => line.endsWith(` ^${id}`))
    const line = (lines[at] ?? '').trimStart()
    this.set(from, lines.filter((_, i) => i !== at).join('\n'), `cut ${id}`)
    const target = this.text(to).split('\n')
    const top = target.findIndex((text) => text.includes('[') && text.includes(' ^ci-'))
    target.splice(top, 0, line)
    this.set(to, target.join('\n'), `paste ${id}`)
  }
}

/** The vault in sync. `M` is in `o.md` first, or two checklists would claim it. */
async function newVault(random: SeededRandom): Promise<RandomVault> {
  const { io, sync } = await synced({ 'o.md': NOTES['o.md'] })
  for (const [path, text] of Object.entries(NOTES)) {
    io.set(path, text)
  }
  await sync.syncAll()
  return new RandomVault(random, { io, sync })
}

/** Run many random histories. A failure shows the seed and the steps that led to it. */
async function run(step: (vault: RandomVault) => Promise<void>): Promise<void> {
  const history = async (seed: number): Promise<void> => {
    const vault = await newVault(seededRandom(seed))
    const next = async (left: number): Promise<void> => {
      if (left > 0) {
        await step(vault)
        await next(left - 1)
      }
    }
    try {
      await next(STEPS)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Seed ${seed}: ${message}\n\n${vault.steps.join('\n\n')}`, { cause: error })
    }
  }
  await Promise.all(Array.from({ length: RUNS }, (_, i) => history(FIRST_SEED + i)))
}

/**
 * The note as the user sees it: without IDs and without the format. A mirror without lines counts
 * as having those in `mirrorItems`, because sync adds them.
 */
function visible(text: string, mirrorItems?: ReadonlyMap<string, ItemContent>): unknown {
  const { checklists, mirrors } = parseNote(text)
  const withLines = <T extends ItemContent & { readonly id?: string }>(item: T): T => {
    const known = item.lines.length === 0 && mirrorItems?.get(item.id ?? '')
    return known ? { ...item, lines: contentAt(known, MIRROR).lines } : item
  }
  return {
    lists: checklists.map((copy) => ({
      preamble: checklistOf(copy).preamble,
      items: copy.items.map((item) => ({
        depth: item.depth,
        ...contentAt(withLines(item), { kind: 'item', depth: item.depth }),
      })),
    })),
    mirrors: mirrors.map((mirror) => contentAt(withLines(mirror), MIRROR)),
  }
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
      // Only `M` is a mirror in a copy. In `m.md` every item is one.
      const mirrorItems = new Map(
        vault.baseItems().filter(([id]) => path === 'm.md' || id === 'ci-m'),
      )
      const { text } = vault.edit(path)

      await vault.syncNotes([path])

      expect(visible(vault.text(path))).toEqual(visible(text, mirrorItems))
      expect(await vault.problems()).toEqual([])
    })
  })

  it('brings notes together that changed at the same time, and loses no item', async () => {
    await run(async (vault) => {
      const before = vault.itemIds()
      const paths = [...COPIES, 'm.md'].filter(() => vault.random.below(3) > 0)
      const edited = paths.map((path) => vault.edit(path).text)
      const isKept = (id: string): boolean =>
        paths.every((path, i) => path === 'm.md' || idsIn(edited[i] ?? '').has(id))

      await vault.syncNotes(paths)

      expect(vault.itemIds()).toEqual(expect.arrayContaining(before.filter(isKept)))
      for (const text of edited.flatMap((note) => note.match(/\[ \] t\d+$/gm) ?? [])) {
        // A new item is in every copy.
        for (const path of COPIES) {
          expect(vault.text(path)).toContain(text)
        }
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

  it('rolls nothing back when a copy that was broken is fixed', async () => {
    await run(async (vault) => {
      const [broken, other] = vault.random.pick([
        ['a.md', 'b.md'],
        ['b.md', 'c.md'],
        ['c.md', 'a.md'],
      ] as const)
      const healthy = vault.text(broken)
      vault.set(broken, healthy.replace('\n\n^ck-a', `\n${BROKEN_LINE}\n^ck-a`), 'break')
      await vault.syncNotes([broken])
      vault.edit(other)
      await vault.syncNotes([other])
      vault.edit(other)
      await vault.syncNotes([other])
      const expected = visible(vault.text(other))
      expect(vault.text(broken)).toContain(BROKEN_LINE)

      vault.set(broken, vault.text(broken).replace(BROKEN_LINE, ''), 'fix')
      await vault.syncNotes([broken])

      expect(visible(vault.text(other))).toEqual(expected)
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
      const expected = visible(vault.text(other))
      vault.failWrites(failing, false)

      await vault.syncNotes([failing])

      expect(visible(vault.text(other))).toEqual(expected)
      expect(await vault.problems()).toEqual([])
    })
  })
})
