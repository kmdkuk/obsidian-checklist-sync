import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StateSync } from './state_sync.js'
import { change, FakeIo, synced } from './state_sync_fixture.js'
import { baseFromData, baseToData, EMPTY_BASE } from './sync_base.js'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A copy of `ck-a` with these list lines. */
function copy(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n\n^ck-a\n`
}

/** The same for `ck-b`. */
function otherCopy(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n\n^ck-b\n`
}

const A = '- [ ] A ^ci-a'
const B = '- [ ] B ^ci-b'
const C = '- [ ] C ^ci-c'

/** Three copies in three notes. */
async function threeCopies(text: string): ReturnType<typeof synced> {
  return synced({ 'a.md': text, 'b.md': text, 'c.md': text })
}

/** The note without the random parts of new IDs. */
function withoutNewIds(text: string | undefined): string | undefined {
  return text?.replace(/\^ci-[a-z0-9]{6}$/gm, '^new')
}

describe('StateSync with changed items', () => {
  it('writes a new text to the other copies and mirrors, and the ID stays', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'b.md': copy(A, B), 'c.md': `${A}\n` })

    await change(io, sync, 'a.md', copy('- [ ] New A ^ci-a', B))

    expect(io.text('b.md')).toBe(copy('- [ ] New A ^ci-a', B))
    expect(io.text('c.md')).toBe('- [ ] New A ^ci-a\n')
  })

  it('writes a text and lines changed in a mirror to every copy', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'c.md': `${A}\n` })

    await change(io, sync, 'c.md', '- [ ] New A ^ci-a\n  - note\n')

    expect(io.text('a.md')).toBe(copy('- [ ] New A ^ci-a', '\t- note', B))
  })

  it('keeps a state changed in one copy and a text changed in another', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A), 'b.md': copy(A) })
    io.set('b.md', copy('- [ ] New A ^ci-a'), 5)

    await change(io, sync, 'a.md', copy('- [x] A ^ci-a'))

    expect(io.text('a.md')).toBe(copy('- [x] New A ^ci-a'))
    expect(io.text('b.md')).toBe(copy('- [x] New A ^ci-a'))
  })

  it('does not touch another checklist with the same texts', async () => {
    const other = otherCopy('- [ ] A ^ci-x', '- [ ] B ^ci-y')
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'b.md': copy(A, B), 'c.md': other })

    await change(io, sync, 'a.md', copy('- [x] A2 ^ci-a'))

    expect(io.text('b.md')).toBe(copy('- [x] A2 ^ci-a'))
    expect(io.text('c.md')).toBe(other)
  })

  it.each([
    ['removed', copy(A, C)],
    ['reordered', copy(C, A, B)],
    ['nested', copy(A, `  ${B}`, `    ${C}`)],
    ['put below a new preamble', copy('- intro', A, B, C)],
  ])('writes items that were %s to the other copies', async (_, changed) => {
    const { io, sync } = await synced({ 'a.md': copy(A, B, C), 'b.md': copy(A, B, C) })

    await change(io, sync, 'a.md', changed)

    expect(io.text('b.md')?.replaceAll('\t', '  ')).toBe(changed)
    expect(io.text('a.md')).toBe(changed)
    expect(io.notices).toEqual([])
  })

  it('does not change the checklist when a mirror moves or goes away', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'c.md': `${A}\n${B}\n` })

    await change(io, sync, 'c.md', `text\n${B}\n`)

    expect(io.text('a.md')).toBe(copy(A, B))
    expect(io.writes).toEqual([])
  })

  it('keeps syncing the mirrors of a removed item, and does not bring it back', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'c.md': `${B}\n`, 'd.md': `${B}\n` })
    await change(io, sync, 'a.md', copy(A))
    await change(io, sync, 'c.md', '- [x] B2 ^ci-b\n')

    expect(io.text('a.md')).toBe(copy(A))
    expect(io.text('d.md')).toBe('- [x] B2 ^ci-b\n')
  })

  it('keeps an item that one copy removed and another one edited', async () => {
    const { io, sync } = await threeCopies(copy(A, B, C))
    io.set('b.md', copy(A, '- [x] B ^ci-b', C), 5)

    await change(io, sync, 'a.md', copy(A, C))

    expect(io.text('a.md')).toBe(copy(A, '- [x] B ^ci-b', C))
    expect(io.text('c.md')).toBe(copy(A, '- [x] B ^ci-b', C))
  })

  it('keeps it too if the note with the edit syncs first', async () => {
    const { io, sync } = await threeCopies(copy(A, B, C))
    io.set('a.md', copy(A, C), 5)

    await change(io, sync, 'b.md', copy(A, '- [x] B ^ci-b', C))

    expect(io.text('a.md')).toBe(copy(A, '- [x] B ^ci-b', C))
    expect(io.text('c.md')).toBe(copy(A, '- [x] B ^ci-b', C))
  })

  it('removes an item that only a mirror edited', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'b.md': copy(A, B), 'c.md': `${B}\n` })
    io.set('c.md', '- [x] B ^ci-b\n', 5)

    await change(io, sync, 'a.md', copy(A))

    expect(io.text('b.md')).toBe(copy(A))
    expect(io.text('c.md')).toBe('- [x] B ^ci-b\n')
  })

  it('moves an item up when the line it was nested under is removed in a mirror', async () => {
    const list = copy(A, '  - sub', `    ${B}`)
    const { io, sync } = await synced({ 'a.md': list, 'b.md': list, 'c.md': `${A}\n  - sub\n` })

    await change(io, sync, 'c.md', `${A}\n  - other\n`)
    expect(io.text('a.md')).toBe(copy(A, '  - other', `    ${B}`))
    await change(io, sync, 'b.md', copy(A, `    ${B}`))

    expect(sync.base.checklists.get('ck-a')?.items[1]?.depth).toBe(1)
    io.writes.length = 0
    await sync.syncAll()
    expect(io.writes).toEqual([])
  })

  it('tells which text it kept if it cannot tell which was edited last', async () => {
    const { io, sync } = await synced({ 'a.md': `${A}\n\n${A}\n` })

    await change(io, sync, 'a.md', '- [ ] X ^ci-a\n\n- [ ] Y ^ci-a\n')
    await change(io, sync, 'a.md', '- [ ] X ^ci-a\n  - 1\n\n- [ ] X ^ci-a\n  - 2\n')

    expect(io.notices).toEqual([
      'Two copies of an item in a.md were changed differently. Kept "X".',
      'Two copies of an item in a.md were changed differently. Kept the upper one.',
    ])
  })
})

describe('StateSync with new items', () => {
  it('gives a new item an ID in its note and writes it to the other copies', async () => {
    const { io, sync } = await threeCopies(copy(A, B))

    await change(io, sync, 'a.md', copy(A, '- [ ] New', B))

    expect(withoutNewIds(io.text('a.md'))).toBe(copy(A, '- [ ] New ^new', B))
    expect(io.text('b.md')).toBe(io.text('a.md'))
    expect(io.text('c.md')).toBe(io.text('a.md'))
  })

  it('keeps new items that two copies added', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A), 'b.md': copy(A) })
    io.set('b.md', copy(A, '- [ ] Two'), 5)

    await change(io, sync, 'a.md', copy('- [ ] One', A))
    await sync.noteChanged('b.md')

    const expected = copy('- [ ] One ^new', A, '- [ ] Two ^new')
    expect(withoutNewIds(io.text('a.md'))).toBe(expected)
    expect(io.text('b.md')).toBe(io.text('a.md'))
  })

  it('leaves an item without text in its copy until it has one', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A), 'b.md': copy(A) })
    await change(io, sync, 'a.md', copy(A, '- [ ] '))
    await change(io, sync, 'b.md', copy(A, B))

    expect(io.text('a.md')).toBe(copy(A, '- [ ] ', B))
    expect(io.text('b.md')).toBe(copy(A, B))
  })

  it('leaves an item with a block ID of the user in its copy and says so once', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A), 'b.md': copy(A) })
    await change(io, sync, 'a.md', copy(A, '- [ ] Mine ^todo'))
    await change(io, sync, 'a.md', copy(B, A, '- [ ] Mine ^todo'))

    expect(io.text('b.md')).toBe(copy(B, A))
    expect(io.notices).toEqual([
      'Checklist sync skipped part of a.md: The item ends with a block ID of your own, so it stays in this copy only (line 2).',
    ])
  })

  it('does not spread an item whose ID could not be written', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A), 'b.md': copy(A) })
    io.failingWrites.add('a.md')
    await change(io, sync, 'a.md', copy(A, '- [ ] New'))
    expect(io.text('b.md')).toBe(copy(A))
    io.failingWrites.clear()

    await sync.noteChanged('a.md')

    expect(withoutNewIds(io.text('b.md'))).toBe(copy(A, '- [ ] New ^new'))
  })

  it('does not take a note for the newest because it wrote an ID to it', async () => {
    const io = new FakeIo()
    io.set('a.md', copy('- [ ] Old ^ci-a', '- [ ] Extra'), 100)
    io.set('b.md', copy('- [ ] New ^ci-a'), 200)
    const sync = new StateSync(io, EMPTY_BASE)

    await sync.syncAll()

    expect(io.text('b.md')).toBe(copy('- [ ] New ^ci-a'))
    expect(io.text('a.md')).toBe(copy('- [ ] New ^ci-a'))
  })

  it('keeps new items in the base after a sync of the whole vault', async () => {
    const io = new FakeIo()
    io.set('a.md', copy('- [ ] A'))
    // The index of the vault learns about the new ID later.
    vi.spyOn(io, 'usedIds').mockReturnValue(new Set(['ck-a']))
    const sync = new StateSync(io, EMPTY_BASE)

    await sync.syncAll()

    expect(sync.base.items.size).toBe(1)
  })
})

describe('StateSync with copies that must not spread', () => {
  it.each([
    ['only a preamble', copy('- Trip')],
    ['an item without text', copy('- Trip', '- [ ] ')],
    ['an item with a block ID of the user', copy('- Trip', '- [ ] foo ^todo')],
    ['a mirror of another checklist', copy('- Trip', '- [ ] M ^ci-m')],
  ])('keeps the items of the others if a copy has only %s left', async (_, emptied) => {
    const list = copy('- Trip', A, B)
    const { io, sync } = await synced({
      'a.md': list,
      'b.md': list,
      'm.md': otherCopy('- [ ] M ^ci-m'),
    })
    await change(io, sync, 'b.md', emptied)

    expect(io.text('a.md')).toBe(list)
    expect(io.text('b.md')).toBe(emptied)
    expect(io.notices).toHaveLength(1)
    // Restored, it catches up with what happened in the meantime.
    await change(io, sync, 'a.md', copy('- Trip', B, C))
    await change(io, sync, 'b.md', list)
    expect(io.text('a.md')).toBe(copy('- Trip', B, C))
    expect(io.text('b.md')).toBe(copy('- Trip', B, C))
  })

  it.each(['', 'Some text'])('keeps the items above a split by %j', async (between) => {
    const { io, sync } = await synced({ 'a.md': copy(A, B, C), 'b.md': copy(A, B, C) })
    await change(io, sync, 'b.md', copy(A, between, B, C))

    expect(io.text('a.md')).toBe(copy(A, B, C))
    expect(io.notices).toHaveLength(1)
    await change(io, sync, 'b.md', copy(A, B, C))
    expect(io.writes).toEqual([])
  })

  it('takes a heading in a list as moving the items above it away', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'b.md': copy(A, B) })

    await change(io, sync, 'b.md', copy(A, '', '# More', B))

    expect(io.text('a.md')).toBe(copy(B))
  })

  it('removes an item from the second of two copies in a note', async () => {
    const { io, sync } = await synced({ 'a.md': `${copy(A, B)}\n${copy(A, B)}` })

    await change(io, sync, 'a.md', `${copy(A, B)}\n${copy(B)}`)

    expect(io.text('a.md')).toBe(`${copy(B)}\n${copy(B)}`)
  })
})

describe('StateSync with times of an open note', () => {
  it.each([
    ['a changed line', '  - new', new Map([[1, 500]])],
    ['a removed line', undefined, new Map<number, number>()],
  ])('counts %s of an item as an edit of the item', async (_, line, lineTimes) => {
    const list = copy(A, '  - old', B)
    const { io, sync } = await synced({ 'a.md': list, 'b.md': list })
    const edited = line === undefined ? copy(A, B) : copy(A, line, B)
    io.set('b.md', copy(A, '  - other', B), 200)
    io.setOpen('a.md', edited, 501, lineTimes)

    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(edited)
    expect(io.text('b.md')).toBe(edited)
  })

  it('tells two copies in a note apart by the times of their lines', async () => {
    const { io, sync } = await synced({ 'a.md': `${copy('- 1', A)}\n${copy('- 1', A)}` })
    const lineTimes = new Map([
      [0, 5],
      [5, 6],
    ])
    io.setOpen('a.md', `${copy('- 2', A)}\n${copy('- 3', A)}`, 6, lineTimes)

    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(`${copy('- 3', A)}\n${copy('- 3', A)}`)
    expect(io.notices).toEqual([])
  })
})

describe('StateSync with an item that moves to another checklist', () => {
  const X = '- [ ] X ^ci-x'

  it.each([
    ['the new place', ['b.md', 'a.md']],
    ['the old place', ['a.md', 'b.md']],
  ])('completes the move if %s syncs first', async (_, order) => {
    const { io, sync } = await synced({
      'a.md': copy(A, X),
      'a2.md': copy(A, X),
      'b.md': otherCopy(B),
      'b2.md': otherCopy(B),
    })
    io.set('a.md', copy(A), 200)
    io.set('b.md', otherCopy(B, X), 200)
    const [first = '', second = ''] = order

    await sync.noteChanged(first)
    await sync.noteChanged(second)

    expect(io.text('a2.md')).toBe(copy(A))
    expect(io.text('b2.md')).toBe(otherCopy(B, X))
  })

  it('skips both copies if two checklists have an item that neither had before', async () => {
    const { io, sync } = await synced({
      'a.md': copy(A),
      'a2.md': copy(A),
      'b.md': otherCopy(B),
      'b2.md': otherCopy(B),
    })
    io.set('a.md', copy(A, X), 200)
    io.set('b.md', otherCopy(B, X), 200)

    await sync.noteChanged('a.md')
    await change(io, sync, 'a2.md', copy('- [x] A ^ci-a'))

    expect(io.text('a.md')).toBe(copy(A, X))
    expect(io.text('a2.md')).toBe(copy('- [x] A ^ci-a'))
    expect(io.text('b2.md')).toBe(otherCopy(B))
    expect(io.notices).toHaveLength(2)
    // Once one is gone, the other one syncs, and the copy catches up.
    await change(io, sync, 'b.md', otherCopy(B))
    await sync.noteChanged('a.md')
    expect(io.text('a.md')).toBe(copy('- [x] A ^ci-a', X))
    expect(io.text('a2.md')).toBe(copy('- [x] A ^ci-a', X))
  })
})

describe('StateSync with a structure that fell behind', () => {
  const list = copy('- intro', A, B)
  const broken = copy('- intro', A, '- [ ] B ^ci-b_')
  const changed = copy('- new intro', B, '- [ ] C2 ^ci-c')

  it('does not roll back what changed while the copy was broken', async () => {
    const { io, sync } = await synced({ 'a.md': list, 'b.md': list })
    await change(io, sync, 'b.md', broken)
    await change(io, sync, 'a.md', changed)

    await change(io, sync, 'b.md', list)

    expect(io.text('a.md')).toBe(changed)
    expect(io.text('b.md')).toBe(changed)
    expect(sync.base.behind.size).toBe(0)
  })

  it('does not roll it back after a restart either', async () => {
    const { io, sync } = await synced({ 'a.md': list, 'b.md': list })
    await change(io, sync, 'b.md', broken)
    await change(io, sync, 'a.md', changed)
    const saved: unknown = JSON.parse(JSON.stringify(baseToData(sync.base)))
    const restarted = new StateSync(io, baseFromData(saved))
    io.set('b.md', list, 300)

    await restarted.syncAll()

    expect([io.text('a.md'), io.text('b.md')]).toEqual([changed, changed])
  })

  it.each(['failingWrites', 'failingReads'] as const)(
    'does not roll it back after %s',
    async (failure) => {
      const { io, sync } = await synced({ 'a.md': list, 'b.md': list })
      io[failure].add('b.md')
      await change(io, sync, 'a.md', changed)
      io[failure].clear()

      await sync.noteChanged('b.md')

      expect([io.text('a.md'), io.text('b.md')]).toEqual([changed, changed])
    },
  )

  it('keeps what the user changed in the copy while it was broken', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B, C), 'b.md': copy(A, B, C) })
    await change(io, sync, 'b.md', copy(A, B, '- [ ] C ^ci-c_'))
    await change(io, sync, 'a.md', copy('- [ ] N ^ci-n', A, B, C))

    await change(io, sync, 'b.md', copy(A, C))

    expect(io.text('a.md')).toBe(copy('- [ ] N ^ci-n', A, C))
    expect(io.text('b.md')).toBe(copy('- [ ] N ^ci-n', A, C))
  })

  it('compares a mirror that was in a code block with its own old lines', async () => {
    const text = copy(A, `  ${B}`, '- note')
    const { io, sync } = await synced({ 'a.md': text, 'b.md': `${B}\n  - note\n` })
    await change(io, sync, 'b.md', `\`\`\`\n${B}\n  - note\n`)
    await change(io, sync, 'a.md', copy(A, `  ${B}`, '- new'))

    await change(io, sync, 'b.md', `${B}\n  - note\n`)

    expect(io.text('a.md')).toBe(copy(A, `  ${B}`, '- new'))
    expect(io.text('b.md')).toBe(`${B}\n  - new\n`)
  })
})

describe('StateSync with formats the random test found', () => {
  it('leaves a copy alone whose first line is indented more than the text below it', async () => {
    const { io, sync } = await synced({ 'a.md': copy(A, B), 'b.md': copy(A, B) })
    const changed = copy(`      ${A}`, '\tmore', B, '- [ ] mine ^todo', C)

    await change(io, sync, 'a.md', changed)

    expect(io.text('a.md')).toBe(changed)
    expect(io.text('b.md')).toBe(copy(A, '\tmore', B, C))
  })

  it('writes a preamble whose first line is indented more than the text below it', async () => {
    const { io, sync } = await synced({ 'a.md': copy('- intro', A), 'b.md': copy('- intro', A) })

    await change(io, sync, 'a.md', copy('    - intro', '\tmore', A))

    expect(io.text('b.md')).toBe(copy('- intro', '\tmore', A))
    expect(sync.base.behind.size).toBe(0)
  })
})
