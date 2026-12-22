import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { StateSync } from './state_sync.js'
import { BROKEN, FakeIo, list, mirror, synced } from './state_sync_fixture.js'
import { EMPTY_BASE } from './sync_base.js'

function muteErrors(): MockInstance<Console['error']> {
  return vi.spyOn(console, 'error').mockImplementation(() => undefined)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('StateSync.noteChanged', () => {
  it('writes a change in a copy to the other copies and the mirrors', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' '), 'c.md': mirror(' ') })
    io.set('a.md', list('x'), 2)

    await sync.noteChanged('a.md')

    expect(io.text('b.md')).toBe(list('x'))
    expect(io.text('c.md')).toBe(mirror('x'))
    expect(io.writes).toEqual(['b.md', 'c.md'])
  })

  it('writes a change in a mirror to every copy', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' '), 'c.md': mirror(' ') })
    io.set('c.md', mirror('x'), 2)

    await sync.noteChanged('c.md')

    expect(io.text('a.md')).toBe(list('x'))
    expect(io.text('b.md')).toBe(list('x'))
  })

  it('writes nothing for the change events of its own writes', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.set('a.md', list('x'), 2)
    await sync.noteChanged('a.md')
    io.writes.length = 0
    io.saved.length = 0

    await sync.noteChanged('b.md')
    await sync.noteChanged('a.md')

    expect(io.writes).toEqual([])
    expect(io.saved).toEqual([])
  })

  it('updates the other copy in the same note', async () => {
    const { io, sync } = await synced({ 'a.md': `${list(' ')}\n${list(' ')}` })
    io.set('a.md', `${list(' ')}\n${list('x')}`, 2)

    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(`${list('x')}\n${list('x')}`)
    expect(io.notices).toEqual([])
  })

  it('syncs custom states as they are', async () => {
    const { io, sync } = await synced({ 'a.md': list('x', '🔥'), 'b.md': list('x', '🔥') })
    io.set('a.md', list('X', '/'), 2)

    await sync.noteChanged('a.md')

    expect(io.text('b.md')).toBe(list('X', '/'))
  })

  it('keeps changes of different items in two copies', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.set('a.md', list('x'), 2)
    io.set('b.md', list(' ', 'x'), 3)

    await Promise.all([sync.noteChanged('a.md'), sync.noteChanged('b.md')])

    expect(io.text('a.md')).toBe(list('x', 'x'))
    expect(io.text('b.md')).toBe(list('x', 'x'))
  })

  it('takes the later of two different changes of one item', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.set('a.md', list('x'), 2)
    io.set('b.md', list('-'), 3)

    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(list('-'))
    expect(io.text('b.md')).toBe(list('-'))
  })

  it('takes the line edited last within one note', async () => {
    const { io, sync } = await synced({ 'a.md': `${mirror(' ')}${mirror(' ')}` })
    io.set(
      'a.md',
      `${mirror('x')}${mirror('-')}`,
      1,
      new Map([
        [0, 5],
        [1, 6],
      ]),
    )

    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(`${mirror('-')}${mirror('-')}`)
    expect(io.notices).toEqual([])
  })

  it('shows a notice if it cannot tell which line of a note was edited last', async () => {
    const { io, sync } = await synced({ 'a.md': `${mirror(' ')}${mirror(' ')}` })
    io.set('a.md', `${mirror('x')}${mirror('-')}`, 2)

    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(`${mirror('x')}${mirror('x')}`)
    expect(io.notices).toEqual([
      'Two copies of an item in a.md were changed differently. Kept "[x]".',
    ])
  })

  it('changes nothing elsewhere when a copy is deleted', async () => {
    const { io, sync } = await synced({ 'a.md': list('x'), 'b.md': list('x') })
    io.set('b.md', 'No list\n', 2)

    await sync.noteChanged('b.md')
    io.remove('b.md')
    await sync.noteChanged('b.md')

    expect(io.text('a.md')).toBe(list('x'))
    expect(io.writes).toEqual([])
  })

  it('leaves a newer edit alone that was made while the sync ran', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    io.set('a.md', list('x', 'x'), 2)
    io.beforeWrite = (path) => io.set(path, list('-', ' '), 3)

    await sync.noteChanged('a.md')
    expect(io.text('b.md')).toBe(list('-', ' '))
    io.beforeWrite = () => undefined

    // The edit has its own change event, and that sync catches up.
    await sync.noteChanged('b.md')

    expect(io.text('a.md')).toBe(list('-', 'x'))
    expect(io.text('b.md')).toBe(list('-', 'x'))
  })

  it('does not write to a note that changed since it was read', async () => {
    const { io, sync } = await synced({ 'a.md': mirror(' ') + mirror(' '), 'b.md': mirror(' ') })
    io.set('a.md', mirror(' ') + mirror('x'), 2)
    io.beforeWrite = (path) => {
      if (path === 'a.md') {
        io.set('a.md', `${mirror(' ')}${mirror('x')}more`, 3)
      }
    }
    await sync.noteChanged('a.md')
    expect(io.text('a.md')).toBe(`${mirror(' ')}${mirror('x')}more`)
    io.beforeWrite = () => undefined

    // The mirror that was not written is no change back to the old state.
    await sync.noteChanged('a.md')

    expect(io.text('a.md')).toBe(`${mirror('x')}${mirror('x')}more`)
    expect(io.text('b.md')).toBe(mirror('x'))
  })

  it('replaces nothing if the note got another copy of the item since it was read', async () => {
    const { io, sync } = await synced({ 'a.md': mirror(' '), 'b.md': mirror(' ') })
    io.beforeWrite = () => io.set('b.md', mirror('-') + mirror(' '), 3)
    io.set('a.md', mirror('x'), 2)

    await sync.noteChanged('a.md')

    expect(io.text('b.md')).toBe(mirror('-') + mirror(' '))
  })

  it('stores new items and checklists in the base', async () => {
    const { io, sync } = await synced({})
    io.set('a.md', list('x'))

    await sync.noteChanged('a.md')

    expect(sync.base.items.get('ci-a')).toEqual({ state: 'x', text: 'Passport', lines: [] })
    expect(sync.base.checklists.get('ck-a')?.items).toEqual([
      { id: 'ci-a', depth: 0 },
      { id: 'ci-b', depth: 0 },
    ])
    expect(io.saved.at(-1)).toBe(sync.base)
  })

  it('updates the state and the text of an item the base knows', async () => {
    const { io, sync } = await synced({ 'a.md': mirror(' ') })
    io.set('a.md', '- [x] New text ^ci-a\n', 2)

    await sync.noteChanged('a.md')

    expect(io.saved).toHaveLength(1)
    expect(io.saved[0]?.items.get('ci-a')).toEqual({ state: 'x', text: 'New text', lines: [] })
  })
})

describe('StateSync diagnostics', () => {
  it('skips a copy with a broken marker and shows one notice', async () => {
    const { io, sync } = await synced({
      'a.md': list(' '),
      'b.md': BROKEN,
      'c.md': list(' '),
    })
    io.set('a.md', list('x'), 2)

    await sync.noteChanged('a.md')
    await sync.noteChanged('b.md')

    expect(io.text('b.md')).toBe(BROKEN)
    expect(io.text('c.md')).toBe(list('x'))
    expect(io.notices).toEqual([
      'Checklist sync skipped part of b.md: The item ID may contain only letters, digits and hyphens (line 2).',
    ])
  })

  it('shows the notice again if the note was fixed and broke again', async () => {
    const { io, sync } = await synced({ 'b.md': BROKEN })
    io.set('b.md', list(' '), 2)
    await sync.noteChanged('b.md')
    io.set('b.md', BROKEN, 3)
    await sync.noteChanged('b.md')

    expect(io.notices).toHaveLength(2)
  })

  it('shows the notice again after the note was forgotten', async () => {
    const { io, sync } = await synced({ 'b.md': BROKEN })
    sync.noteMoved('b.md')
    await sync.noteChanged('b.md')

    expect(io.notices).toHaveLength(2)
  })

  it('skips an emptied copy and keeps the items of the others', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' '), 'c.md': list(' ') })
    io.set('b.md', '# Trip\n\n^ck-a\n', 2)
    await sync.noteChanged('b.md')
    io.set('a.md', list('x'), 3)
    await sync.noteChanged('a.md')

    expect(io.text('b.md')).toBe('# Trip\n\n^ck-a\n')
    expect(io.text('c.md')).toBe(list('x'))
    expect(io.notices).toHaveLength(1)
  })
})

describe('StateSync queue and errors', () => {
  it('joins a sync of the same note that has not started', async () => {
    const { io, sync } = await synced({ 'a.md': list(' ') })

    await Promise.all([
      sync.noteChanged('a.md'),
      sync.noteChanged('a.md'),
      sync.noteChanged('a.md'),
    ])

    expect(io.reads).toEqual(['a.md'])
  })

  it('writes the other notes and goes on if one write fails', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' '), 'c.md': list(' ') })
    const errors = muteErrors()
    io.failingWrites.add('b.md')
    io.set('a.md', list('x'), 2)
    await sync.noteChanged('a.md')

    expect(io.text('c.md')).toBe(list('x'))
    expect(sync.base.items.get('ci-a')?.state).toBe('x')
    expect(errors).toHaveBeenCalledOnce()

    io.set('a.md', list('x', 'x'), 3)
    await sync.noteChanged('a.md')

    expect(io.text('c.md')).toBe(list('x', 'x'))
  })

  it('syncs the other notes if one cannot be read', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' '), 'c.md': list(' ') })
    const errors = muteErrors()
    io.failingReads.add('b.md')
    io.set('a.md', list('x'), 2)

    await sync.noteChanged('a.md')

    expect(io.text('c.md')).toBe(list('x'))
    expect(errors).toHaveBeenCalledOnce()
  })

  it('goes on after an unexpected error', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    const errors = muteErrors()
    vi.spyOn(io, 'pathsWith').mockImplementationOnce(() => {
      throw new Error('index failed')
    })
    io.set('a.md', list('x'), 2)

    await sync.noteChanged('a.md')
    expect(errors).toHaveBeenCalledOnce()
    await sync.noteChanged('a.md')

    expect(io.text('b.md')).toBe(list('x'))
  })
})

describe('StateSync.syncAll', () => {
  it('takes the newest state without a base', async () => {
    const io = new FakeIo()
    io.set('a.md', list('x'), 1)
    io.set('b.md', list('-'), 2)
    const sync = new StateSync(io, EMPTY_BASE)

    await sync.syncAll()

    expect(io.text('a.md')).toBe(list('-'))
    expect(io.text('b.md')).toBe(list('-'))
  })

  it('takes the changed state with a base, even from an older note', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'b.md': list(' ') })
    const restarted = new StateSync(io, sync.base)
    io.set('a.md', list('x'), 2)
    io.set('b.md', list(' '), 9)

    await restarted.syncAll()

    expect(io.text('b.md')).toBe(list('x'))
  })

  it('drops entries from the base that the vault no longer has', async () => {
    const { io, sync } = await synced({ 'a.md': list(' '), 'c.md': mirror(' ') })
    io.remove('a.md')

    await sync.syncAll()

    expect(Array.from(sync.base.items.keys())).toEqual(['ci-a'])
    expect(sync.base.checklists.size).toBe(0)
    expect(io.saved.at(-1)).toBe(sync.base)
  })

  it('stores the structure of a new checklist from its newest copy', async () => {
    const io = new FakeIo()
    io.set('a.md', list(' '), 1)
    io.set('b.md', '- [ ] Passport ^ci-a\n\n^ck-a\n', 2)
    const sync = new StateSync(io, EMPTY_BASE)

    await sync.syncAll()

    expect(sync.base.checklists.get('ck-a')?.items).toEqual([{ id: 'ci-a', depth: 0 }])
  })

  it('writes and saves nothing if the vault is in sync', async () => {
    const { io, sync } = await synced({ 'a.md': list('x'), 'b.md': list('x') })

    await sync.syncAll()

    expect(io.writes).toEqual([])
    expect(io.saved).toEqual([])
  })
})
