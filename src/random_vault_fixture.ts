// A vault with a random history, for the random tests of the sync engine.
import { type ItemContent, parseNote } from './checklist_parser.js'
import { checklistOf, contentAt, MIRROR, sameChecklist, sameItem } from './content_equality.js'
import { type RandomEdit, randomCopyEdit, randomMirrorEdit } from './random_edits_fixture.js'
import { type SeededRandom, seededRandom } from './random_fixture.js'
import type { StateSync } from './state_sync.js'
import { type FakeIo, synced } from './state_sync_fixture.js'
import { type ItemOwner, itemOwnerIn } from './sync_decision.js'

const STEPS = 12

// Different formats, a mirror of another checklist and a task of its own in the copies.
export const NOTES = {
  'a.md':
    '# A\n\n- intro\n- [ ] A ^ci-a\n  - note\n  - [ ] B ^ci-b\n- [ ] C ^ci-c\n- [ ] D ^ci-d\n\n^ck-a\n',
  'b.md':
    '3. intro\n4. [ ] A ^ci-a\n    1. note\n    2. [ ] B ^ci-b\n       - [ ] M ^ci-m\n5. [ ] C ^ci-c\n6. [ ] D ^ci-d\n\n^ck-a\n',
  'c.md':
    '* intro\n* [ ] A ^ci-a\n\t* note\n\t* [ ] B ^ci-b\n* [ ] mine ^todo\n* [ ] C ^ci-c\n* [ ] D ^ci-d\n\n^ck-a',
  // Two copies in one note, with CRLF.
  'd.md':
    '- intro\r\n- [ ] A ^ci-a\r\n  - note\r\n  - [ ] B ^ci-b\r\n- [ ] C ^ci-c\r\n- [ ] D ^ci-d\r\n\r\n^ck-a\r\n\r\n1. intro\r\n2. [ ] A ^ci-a\r\n   1. note\r\n   2. [ ] B ^ci-b\r\n3. [ ] C ^ci-c\r\n4. [ ] D ^ci-d\r\n\r\n^ck-a\r\n',
  'm.md': '- [ ] A ^ci-a\n  - note\n\n- [ ] M ^ci-m\n\ntext\n\n- [ ] C ^ci-c\n',
  'o.md': '- [ ] M ^ci-m\n- [ ] N ^ci-n\n\n^ck-b\n',
  'p.md': '1. [ ] M ^ci-m\n2. [ ] N ^ci-n\n\n^ck-b\n',
}
export const COPIES = ['a.md', 'b.md', 'c.md', 'd.md']
export const OTHER_COPIES = ['o.md', 'p.md']

/** One vault with its random history. */
export class RandomVault {
  readonly steps: string[] = []
  readonly random: SeededRandom
  private readonly io: FakeIo
  private readonly sync: StateSync
  private clock = 1000
  /** While set, edits get the same time, so that the paths decide. */
  isClockStopped = false
  private texts = 0

  constructor(random: SeededRandom, { io, sync }: { io: FakeIo; sync: StateSync }) {
    this.random = random
    this.io = io
    this.sync = sync
  }

  text(path: string): string {
    return this.io.text(path) ?? ''
  }

  /** The checklist that each item is in now. */
  itemOwner(): ItemOwner {
    return itemOwnerIn(this.sync.base)
  }

  /** Edit a note without syncing it. `text` is what the edit starts from. */
  edit(path: string, text = this.text(path)): RandomEdit {
    const newText = (): string => `t${this.texts++}`
    const edit = COPIES.includes(path)
      ? randomCopyEdit(text, this.random, newText, { itemOwner: this.itemOwner() })
      : randomMirrorEdit(text, this.random, newText)
    this.set(path, edit.text, edit.name)
    return edit
  }

  set(path: string, text: string, name: string): void {
    this.steps.push(`${name} in ${path}:\n${text}`)
    this.io.set(path, text, this.clock)
    this.clock += this.isClockStopped ? 0 : 1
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
    // `d.md` has CRLF.
    const linesOf = (path: string): string[] => this.text(path).split(/\r?\n/)
    const endOf = (path: string): string => (this.text(path).includes('\r\n') ? '\r\n' : '\n')
    const lines = linesOf(from)
    const at = lines.findIndex((line) => line.endsWith(` ^${id}`))
    const line = (lines[at] ?? '').trimStart()
    this.set(from, lines.filter((_, i) => i !== at).join(endOf(from)), `cut ${id}`)
    const target = linesOf(to)
    const top = target.findIndex((text) => text.includes('[') && text.includes(' ^ci-'))
    target.splice(top, 0, line)
    this.set(to, target.join(endOf(to)), `paste ${id}`)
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
export async function runHistories(
  { runs, firstSeed }: { readonly runs: number; readonly firstSeed: number },
  step: (vault: RandomVault) => Promise<void>,
): Promise<void> {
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
      if (error instanceof Error) {
        error.message = `Seed ${seed}: ${error.message}\n\n${vault.steps.join('\n\n')}`
      }
      throw error
    }
  }
  await Promise.all(Array.from({ length: runs }, (_, i) => history(firstSeed + i)))
}
