import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeView } from './open_editors_fixture.js'
import { insertAt, Note } from './undo_note_fixture.js'

const A = '- [ ] A ^ci-aaaaaa'
const C = '- [ ] C ^ci-cccccc'
const END = '\n\n^ck-one\n'
const MILK = '- [ ] Milk'
const MILK_WITH_ID = `${MILK} ^ci-milk01`

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000 })
})

afterEach(() => {
  vi.useRealTimers()
})

describe.each([1, 2])('text that sync has nothing to do with, in %i pane(s)', (panes) => {
  const NOTE = `# Heading\n\n- intro\n${A}\n${C}${END}\nHello world\n\nNote: - [ ] B ^ci-bbbbbb\n`

  async function undone(edit: (view: FakeView) => void): Promise<string> {
    const note = new Note(NOTE, panes)
    note.sync('[ ] A', '[x] A')
    note.user(edit)
    return (await note.undo()).replace('[x] A', '[ ] A')
  }

  it.each(['Hello world', '# Heading', '- intro', 'Note:', 'Note: '])(
    'stays when Enter behind %j is undone',
    async (text) => {
      expect(
        await undone((view) => {
          view.cursorAfter(text)
          view.enter('')
        }),
      ).toBe(NOTE)
      expect(
        await undone((view) => {
          view.cursorAfter(text)
          view.type('\n')
        }),
      ).toBe(NOTE)
    },
  )

  it.each(['Hello world', 'world', '# Heading', '- intro', '\nHello world', 'Hello world\n', A])(
    'comes back when deleting %j is undone',
    async (text) => {
      expect(await undone((view) => view.replace(text === A ? C : text, ''))).toBe(NOTE)
    },
  )

  it('comes back also on a line next to one that sync removed', async () => {
    const note = new Note(`${A}\n${C}\n\nHello`, panes)
    note.sync(`\n${C}`, '')
    const before = note.text
    note.user(insertAt(A.length + 1, 'typed'))
    const typed = note.text
    note.user((view) => view.replace('typed', ''))

    expect(await note.undo()).toBe(typed)
    expect(await note.undo()).toBe(before)
    expect(await note.redo()).toBe(typed)
  })

  it.each([
    ['', 'typed'],
    ['- ', 'typed'],
  ])('comes back on the line %jtyped if it was edited before the write', async (marker, text) => {
    const before = `${marker}${text}\n${C}\n${A}${END}`
    const note = new Note(before, panes)
    note.user((view) => view.replace(text, ''))
    note.sync(`${C}\n`, '')

    expect(await note.undo()).toBe(before.replace(`${C}\n`, ''))
  })

  it.each(['', '# Heading\n'])(
    'comes back as a line of its own below %j when sync removed the line below it',
    async (above) => {
      const note = new Note(`${above}${A}\n  typed\n${C}\n- end${END}`, panes)
      note.user((view) => view.replace('  typed\n', ''))
      note.sync(`\n${C}`, '')

      expect(await note.undo()).toBe(`${above}${A}\n  typed\n- end${END}`)
    },
  )

  it('comes back, if on the other side of a blank line, above a line that sync removed', async () => {
    const note = new Note(`# Heading\n\n- intro\n${C}\n${A}${END}`, panes)
    note.user((view) => view.replace('- intro\n', ''))
    note.sync(`${C}\n`, '')

    expect(await note.undo()).toBe(`# Heading\n- intro\n\n${A}${END}`)
  })

  it('stays free of pieces of a line that sync removed', async () => {
    const note = new Note(`- intro\n${C}\n${A}${END}`, panes)
    note.user((view) => view.setState(1, 'x'))
    note.sync(`${C.replace('[ ]', '[x]')}\n`, '')

    expect(await note.undo()).toBe(`- intro\n${A}${END}`)
  })

  it('keeps the ID of an item when a pasted copy of it is undone', async () => {
    const note = new Note(`${A}\n${MILK}${END}`, panes)
    note.sync(MILK, MILK_WITH_ID)
    const before = note.text
    note.user(insertAt(before.indexOf('\n\n'), `\n${MILK_WITH_ID}`))

    expect(await note.undo()).toBe(before)
  })
})
