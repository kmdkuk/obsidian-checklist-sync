import { beforeEach, describe, expect, it, vi } from 'vitest'
import { change, synced } from './state_sync_fixture.js'

const A = '- [ ] A ^ci-a'
const B = '- [ ] B ^ci-b'
const C = '- [ ] C ^ci-c'

function copy(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n\n^ck-a\n`
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

// Shift+Enter leaves a line with only the indent until the user types more. A sync can run then.
describe('StateSync with a new line in an item that has no text yet', () => {
  it.each([
    ['first', [A, '      ', B, C], [A, '      note', B, C], [A, '\tnote', B, C]],
    ['middle', [A, B, '      ', C], [A, B, '      note', C], [A, B, '\tnote', C]],
    ['last', [A, B, C, '      '], [A, B, C, '      note'], [A, B, C, '\tnote']],
  ])('removes nothing and syncs once there is text, below the %s item', async (_, ...texts) => {
    const [blank, typed, expected] = texts
    const list = copy(A, B, C)
    const { io, sync } = await synced({ 'a.md': list, 'b.md': list, 'm.md': `${B}\n` })

    await change(io, sync, 'a.md', copy(...blank))
    await sync.syncAll()

    expect(io.writes).toEqual([])
    expect(io.text('b.md')).toBe(list)
    expect(io.notices).toHaveLength(1)

    await change(io, sync, 'a.md', copy(...typed))

    expect(io.text('a.md')).toBe(copy(...typed))
    expect(io.text('b.md')).toBe(copy(...expected))
    expect(sync.base.items.size).toBe(3)
    expect(sync.base.behind.size).toBe(0)
  })
})
