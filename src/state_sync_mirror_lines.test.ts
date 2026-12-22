import { describe, expect, it } from 'vitest'
import { change, synced } from './state_sync_fixture.js'

const ITEM = '- [ ] A ^ci-a\n\t- nested\n- below'
const COPY = `${ITEM}\n- [ ] B ^ci-b\n\n^ck-a\n`
/** `ITEM` as a mirror: every line is nested. */
const MIRROR = '- [ ] A ^ci-a\n\t- nested\n\t- below\n'

describe('StateSync with mirrors that lack lines', () => {
  it('adds the lines to a task line that was pasted alone', async () => {
    const { io, sync } = await synced({ 'a.md': COPY })

    await change(io, sync, 'm.md', '- [ ] A ^ci-a\n')

    expect(io.text('a.md')).toBe(COPY)
    expect(io.text('m.md')).toBe(MIRROR)
  })

  it('keeps the lines in the other copies when only the `^ck-` line is deleted', async () => {
    const { io, sync } = await synced({ 'a.md': COPY, 'b.md': COPY })

    await change(io, sync, 'a.md', COPY.replace('\n^ck-a\n', ''))

    expect(io.text('b.md')).toBe(COPY)
  })

  it('syncs the text and state of a mirror without lines, and keeps the lines', async () => {
    const { io, sync } = await synced({ 'a.md': COPY })

    await change(io, sync, 'm.md', '- [x] New ^ci-a\n')

    expect(io.text('a.md')).toBe(COPY.replace('[ ] A', '[x] New'))
    expect(io.text('m.md')).toBe(MIRROR.replace('[ ] A', '[x] New'))
  })

  it('brings the lines back when all of them are removed in a mirror', async () => {
    const { io, sync } = await synced({ 'a.md': COPY, 'm.md': MIRROR })

    await change(io, sync, 'm.md', '- [ ] A ^ci-a\n')

    expect(io.text('a.md')).toBe(COPY)
    expect(io.text('m.md')).toBe(MIRROR)
  })

  it('removes a single line that is removed in a mirror', async () => {
    const { io, sync } = await synced({ 'a.md': COPY, 'm.md': MIRROR })

    await change(io, sync, 'm.md', MIRROR.replace('\t- nested\n', ''))

    expect(io.text('a.md')).not.toContain('nested')
    expect(io.text('a.md')).toContain('- below')
  })

  it('removes the lines everywhere when a copy removes them', async () => {
    const { io, sync } = await synced({ 'a.md': COPY, 'm.md': MIRROR })

    await change(io, sync, 'a.md', '- [ ] A ^ci-a\n- [ ] B ^ci-b\n\n^ck-a\n')

    expect(io.text('m.md')).toBe('- [ ] A ^ci-a\n')
  })

  it('keeps the lines without a base, also if the mirror is newer', async () => {
    const { io, sync } = await synced({})
    io.set('a.md', COPY, 1)
    io.set('m.md', '- [ ] A ^ci-a\n', 2)
    await sync.syncAll()

    expect(io.text('a.md')).toBe(COPY)
    expect(io.text('m.md')).toBe(MIRROR)
  })
})
