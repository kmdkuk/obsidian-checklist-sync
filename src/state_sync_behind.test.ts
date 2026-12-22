import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StateSync } from './state_sync.js'
import { BROKEN, change, type FakeIo, list, mirror, synced } from './state_sync_fixture.js'
import { baseFromData, baseToData } from './sync_base.js'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A note with a healthy mirror and a copy of the list. */
function both(healthy: string, copy: string): string {
  return `${mirror(healthy)}\n${copy}`
}

/** A copy, and the same item in a code block. */
function withExample(state: string): string {
  return `${list(state)}\n\`\`\`\n${mirror(' ')}\`\`\`\n`
}

/** A mirror, and links to the item. */
function withLink(state: string): string {
  return `See [[a#^ci-a]] ![[a#^ci-a]]\n\n${mirror(state)}`
}

/** `b.md` is broken, and `a.md` was changed to `x` since. */
async function withBrokenCopy(): Promise<{ io: FakeIo; sync: StateSync }> {
  const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' '), 'c.md': mirror(' ') })
  io.set('b.md', BROKEN, 2)
  await sync.noteChanged('b.md')
  await change(io, sync, 'a.md', list('x'))
  return { io, sync }
}

describe('StateSync with a copy that fell behind', () => {
  it('gives the copy the new state once its marker is fixed', async () => {
    const { io, sync } = await withBrokenCopy()

    await change(io, sync, 'b.md', list(' '))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('x'), list('x')])
    expect(io.text('c.md')).toBe(mirror('x'))
    expect(sync.base.behind.size).toBe(0)
  })

  it('remembers it over a restart', async () => {
    const { io, sync } = await withBrokenCopy()
    const saved: unknown = JSON.parse(JSON.stringify(baseToData(sync.base)))
    const restarted = new StateSync(io, baseFromData(saved))
    io.set('b.md', list(' '), 200)

    await restarted.syncAll()

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('x'), list('x')])
    expect(restarted.base.behind.size).toBe(0)
  })

  it('syncs a change the user made while the marker was broken', async () => {
    const { io, sync } = await withBrokenCopy()

    await change(io, sync, 'b.md', list('/'))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('/'), list('/')])
  })

  it('keeps the oldest state over several changes', async () => {
    const { io, sync } = await withBrokenCopy()
    await change(io, sync, 'a.md', list('-'))

    await change(io, sync, 'b.md', list(' '))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('-'), list('-')])
  })

  it('syncs a later change back to the old state', async () => {
    const { io, sync } = await withBrokenCopy()
    await change(io, sync, 'b.md', list(' '))

    await change(io, sync, 'b.md', list(' '))

    expect(io.text('a.md')).toBe(list(' '))
  })

  it('catches up after a failed write', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.failingWrites.add('b.md')
    await change(io, sync, 'a.md', list('x'))
    io.failingWrites.clear()

    await change(io, sync, 'b.md', list(' ', '-'))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('x', '-'), list('x', '-')])
    expect(sync.base.behind.size).toBe(0)
  })

  it('catches up after a failed read, for the items the note has', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'c.md': mirror(' ') })
    io.failingReads.add('c.md')
    // The failure must not matter for other items of the same sync.
    await change(io, sync, 'a.md', list('x', 'x'))
    expect(sync.base.behind).toEqual(
      new Map([
        [
          'c.md',
          {
            items: new Map([['ci-a', { state: ' ', text: 'Passport', lines: [] }]]),
            checklists: new Map(),
          },
        ],
      ]),
    )
    io.failingReads.clear()

    await sync.noteChanged('c.md')

    expect([io.text('a.md'), io.text('c.md')]).toEqual([list('x', 'x'), mirror('x')])
  })

  it('syncs the healthy copy of a note that also has a broken one', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': both(' ', BROKEN) })
    await change(io, sync, 'a.md', list('x'))
    expect(io.text('b.md')).toBe(both('x', BROKEN))
    // The state the broken copy still has is a real change in the healthy one.
    await change(io, sync, 'b.md', both(' ', BROKEN))
    expect(io.text('a.md')).toBe(list(' '))
    await change(io, sync, 'a.md', list('x'))

    await change(io, sync, 'b.md', both('x', list(' ')))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('x'), both('x', list('x'))])
  })

  it('notices a marker that breaks while the sync runs', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.beforeWrite = () => io.set('b.md', BROKEN, 3)
    await change(io, sync, 'a.md', list('x'))

    await change(io, sync, 'b.md', list(' '))

    expect(io.text('a.md')).toBe(list('x'))
  })

  it('moves with a renamed note', async () => {
    const { io, sync } = await withBrokenCopy()
    io.remove('b.md')
    io.set('d.md', list(' '), 200)
    sync.noteMoved('b.md', 'd.md')
    await sync.noteChanged('d.md')

    expect([io.text('a.md'), io.text('d.md')]).toEqual([list('x'), list('x')])
    expect(sync.base.behind.size).toBe(0)
  })

  it('is forgotten with a deleted note', async () => {
    const { io, sync } = await withBrokenCopy()
    io.remove('b.md')

    sync.noteMoved('b.md')

    expect(sync.base.behind.size).toBe(0)
    expect(io.saved.at(-1)).toBe(sync.base)
  })

  it('does not bring back the loser of a conflict after a failed write', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.set('b.md', list('-'), 2)
    io.failingWrites.add('b.md')
    await change(io, sync, 'a.md', list('x'))
    io.failingWrites.clear()

    await change(io, sync, 'b.md', list('-', 'x'))

    expect(io.text('a.md')).toBe(list('x', 'x'))
  })

  it('gives the copy the new state after a fence above it was open for a while', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    await change(io, sync, 'b.md', `\`\`\`\n${list(' ')}`)
    await change(io, sync, 'a.md', list('x'))
    // Another sync of the note must not drop what is remembered.
    await sync.noteChanged('b.md')

    await change(io, sync, 'b.md', `\`\`\`\n\`\`\`\n${list(' ')}`)

    expect(io.text('a.md')).toBe(list('x'))
    expect(io.text('b.md')).toBe(`\`\`\`\n\`\`\`\n${list('x')}`)
    expect(sync.base.behind.size).toBe(0)
  })

  it('syncs a change the user made while the copy was in an open fence', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    await change(io, sync, 'b.md', `\`\`\`\n${list(' ')}`)
    await change(io, sync, 'a.md', list('x'))

    await change(io, sync, 'b.md', list('/'))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('/'), list('/')])
  })

  it('syncs both ways in a note that also has the item in a code example', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': withExample(' ') })

    await change(io, sync, 'b.md', withExample('x'))
    expect(io.text('a.md')).toBe(list('x'))
    await change(io, sync, 'b.md', withExample(' '))

    expect(io.text('a.md')).toBe(list(' '))
  })

  it('does not take a link to an item for a copy that fell behind', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': withLink(' ') })
    await change(io, sync, 'a.md', list('x'))
    expect(sync.base.behind.size).toBe(0)

    await change(io, sync, 'b.md', mirror(' '))

    expect(io.text('a.md')).toBe(list(' '))
  })

  it('remembers a copy with text after its ID', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': mirror(' ') })
    await change(io, sync, 'b.md', '- [ ] Passport ^ci-a more\n')
    await change(io, sync, 'a.md', list('x'))

    await change(io, sync, 'b.md', mirror(' '))

    expect([io.text('a.md'), io.text('b.md')]).toEqual([list('x'), mirror('x')])
  })

  it('stores a failed write under the new path if the note was renamed during the sync', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.failingWrites.add('b.md')
    await change(io, sync, 'a.md', list('x'))
    io.failingWrites.clear()
    io.set('b.md', list('/'), 201)
    io.beforeWrite = (path) => {
      if (path === 'b.md') {
        io.remove('b.md')
        io.set('d.md', list('/'), 201)
        sync.noteMoved('b.md', 'd.md')
        throw new Error('Note not found')
      }
    }
    io.set('a.md', list('-'), 202)
    await sync.noteChanged('a.md')

    await sync.noteChanged('d.md')

    expect([io.text('a.md'), io.text('d.md')]).toEqual([list('-'), list('-')])
    expect(Array.from(sync.base.behind.keys())).toEqual([])
  })

  it('stores a failed write under the path the note had in that round', async () => {
    const list1 = '- [ ] A ^ci-a\n- [ ] X ^ci-x\n\n^ck-a\n'
    const own = '- [ ] B ^ci-b\n\n^ck-b\n'
    const withMirror = '- [ ] B ^ci-b\n- [ ] X ^ci-x\n\n^ck-b\n'
    const { io, sync } = await synced({ 'a.md': list1 })
    // After `a.md`, or two checklists would claim the item.
    io.set('a2.md', list1)
    io.set('b.md', withMirror)
    io.set('b2.md', own)
    await sync.syncAll()
    // While the first round writes, another note takes the place of `b.md`.
    io.beforeWrite = () => {
      io.beforeWrite = () => undefined
      io.set('b-old.md', withMirror, 1)
      sync.noteMoved('b.md', 'b-old.md')
      io.set('b.md', own, 1)
      io.failingWrites.add('b.md')
    }

    await change(io, sync, 'a.md', '- [ ] A ^ci-a\n\n^ck-a\n')

    expect(sync.base.checklists.get('ck-b')?.items).toHaveLength(2)
    expect(Array.from(sync.base.behind.keys())).toEqual(['b.md'])
  })

  it.each([
    ['text', '- [ ] A2 ^ci-a\n  - old', '- [ ] A2 ^ci-a\n  - new'],
    ['lines', '- [ ] A ^ci-a\n  - mine', '- [ ] B ^ci-a\n  - mine'],
  ])('keeps what changed elsewhere if only the %s changed here', async (_, fixed, expected) => {
    const end = '\n- [ ] C ^ci-c\n\n^ck-a\n'
    const old = `- [ ] A ^ci-a\n  - old${end}`
    const { io, sync } = await synced({ 'a.md': old, 'b.md': old })
    await change(io, sync, 'b.md', old.replace('ci-c', 'ci-c_'))
    const [task] = expected.replace('A2', 'A').split('\n')
    await change(io, sync, 'a.md', `${task}\n  - new${end}`)

    await change(io, sync, 'b.md', fixed + end)

    expect([io.text('a.md'), io.text('b.md')]).toEqual([expected + end, expected + end])
    expect(sync.base.behind.size).toBe(0)
  })

  it('stores nothing for a note that was deleted during the sync', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.beforeWrite = () => {
      io.remove('b.md')
      sync.noteMoved('b.md')
      throw new Error('Note not found')
    }

    await change(io, sync, 'a.md', list('x'))

    expect(sync.base.behind.size).toBe(0)
  })
})
