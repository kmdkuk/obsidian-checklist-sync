import { EditorState } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type FakeView, Workspace } from './open_editors_fixture.js'
import { repairChanges } from './undo_repair.js'

const A = '- [ ] A ^ci-aaaaaa'
const C = '- [ ] C ^ci-cccccc'
const END = '\n\n^ck-one\n'
const MILK = '- [ ] Milk'
const MILK_WITH_ID = `${MILK} ^ci-milk01`

/** A note open in one or two panes, which Obsidian keeps the same. */
class Note {
  readonly view: FakeView
  private readonly workspace: Workspace
  private readonly other: FakeView | undefined

  constructor(text: string, panes: number) {
    this.workspace = new Workspace(text)
    this.view = this.workspace.open()
    this.other = panes === 2 ? this.workspace.open() : undefined
  }

  /** The text, which is the same in every pane. */
  get text(): string {
    if (this.other && this.other.text !== this.view.text) {
      throw new Error(`The panes differ:\n${this.view.text}\n---\n${this.other.text}`)
    }
    return this.view.text
  }

  /** An edit by the user, long enough after the one before to be an undo step of its own. */
  user(edit: (view: FakeView) => void): void {
    vi.advanceTimersByTime(5000)
    edit(this.view)
    this.copy()
  }

  /** Let sync replace a part of the note. */
  sync(old: string, text: string): void {
    this.workspace.editors.write('a.md', (note) => {
      if (!note.includes(old)) {
        throw new Error(`"${old}" is not in the note:\n${note}`)
      }
      return note.replace(old, () => text)
    })
  }

  async undo(): Promise<string> {
    await this.view.undo()
    this.copy()
    return this.text
  }

  async redo(): Promise<string> {
    await this.view.redo()
    this.copy()
    return this.text
  }

  /** What Obsidian does about 10 ms after a change in one pane. */
  private copy(): void {
    if (this.other && this.other.text !== this.view.text) {
      this.other.edit({ from: 0, to: this.other.text.length, insert: this.view.text }, 'set')
    }
  }
}

function insertAt(pos: number, insert: string): (view: FakeView) => void {
  return (view) => void view.edit({ from: pos, insert }, 'input.type')
}

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000 })
})

afterEach(() => {
  vi.useRealTimers()
})

describe.each([1, 2])('undo after a write by sync, with the note in %i pane(s)', (panes) => {
  describe('to a line the user had edited', () => {
    it.each([
      ['state', '- [x] A ^ci-aaaaaa', '- [-] A ^ci-aaaaaa'],
      ['wide state', '- [🔥] A ^ci-aaaaaa', '- [🎉] A ^ci-aaaaaa'],
      ['text', '- [ ] Apple ^ci-aaaaaa', '- [ ] Pear ^ci-aaaaaa'],
    ])('keeps the %s sync wrote, on redo as well', async (_, edited, written) => {
      const note = new Note(`${A}\n${C}${END}`, panes)
      note.user((view) => view.replace(A, edited))
      note.sync(edited, written)

      expect(await note.undo()).toBe(`${written}\n${C}${END}`)
      expect(await note.redo()).toBe(`${written}\n${C}${END}`)
      expect(await note.undo()).toBe(`${written}\n${C}${END}`)
    })

    it('still undoes and redoes what the user did after the write', async () => {
      const note = new Note(`${A}\n${C}${END}`, panes)
      note.user((view) => view.replace('A', 'Apple'))
      note.sync('Apple', 'Pear')
      const synced = note.text
      note.user((view) => view.replace('Pear', 'Pear tart'))
      const edited = note.text

      expect(await note.undo()).toBe(synced)
      expect(await note.undo()).toBe(synced)
      // The repair left nothing of the first edit to redo, so this is the second one.
      expect(await note.redo()).toBe(edited)
    })

    it('lets a second undo revert an older edit elsewhere', async () => {
      const note = new Note(`${A}${END}old`, panes)
      note.user((view) => view.replace('old', 'new'))
      note.user((view) => view.setState(0, 'x'))
      note.sync('[x]', '[-]')

      expect(await note.undo()).toBe(`- [-] A ^ci-aaaaaa${END}new`)
      expect(await note.undo()).toBe(`- [-] A ^ci-aaaaaa${END}old`)
    })
  })

  describe('that added an ID', () => {
    it('removes the ID with an item typed above another one', async () => {
      const before = `${A}${END}`
      const note = new Note(before, panes)
      note.user(insertAt(0, `${MILK}\n`))
      note.sync(MILK, MILK_WITH_ID)

      expect(await note.undo()).toBe(before)
      expect(await note.redo()).toBe(`${MILK}\n${before}`)
      expect(await note.undo()).toBe(before)
    })

    it.each([
      ['a line without a checkbox', '- Bring these', ''],
      ['an item', A, ''],
      ['a task without text', '- [ ] ', ''],
      ['an item, at the end of the list', `${C}\n${A}`, ''],
      ['a blank line', '', `\n${A}`],
    ])('removes the ID with an item typed below %s', async (_, above, below) => {
      const before = `${above}${below}${END}`
      const note = new Note(before, panes)
      note.user(insertAt(above.length, `\n${MILK}`))
      note.sync(MILK, MILK_WITH_ID)

      expect(await note.undo()).toBe(before)
      expect(await note.redo()).toBe(`${above}\n${MILK}${below}${END}`)
      expect(await note.undo()).toBe(before)
    })

    it('removes the ID with an item typed in a blank line', async () => {
      const note = new Note(`${A}\n${END}`, panes)
      note.user(insertAt(A.length + 1, MILK))
      note.sync(MILK, MILK_WITH_ID)

      expect(await note.undo()).toBe(`${A}\n${END}`)
    })

    it('keeps the ID while the line stays a task', async () => {
      const note = new Note(`${A}\n- [ ] ${END}`, panes)
      note.user(insertAt(`${A}\n- [ ] `.length, 'Milk'))
      note.sync(MILK, MILK_WITH_ID)

      expect(await note.undo()).toBe(`${A}\n- [ ]  ^ci-milk01${END}`)
      expect(await note.redo()).toBe(`${A}\n${MILK_WITH_ID}${END}`)
    })

    it('moves the ID behind text that comes back at the end of the line', async () => {
      const note = new Note(`- [ ] Foo Old${END}`, panes)
      note.user((view) => view.replace(' Old', ''))
      note.sync('- [ ] Foo', '- [ ] Foo ^ci-foo001')

      expect(await note.undo()).toBe(`- [ ] Foo Old ^ci-foo001${END}`)
      expect(await note.redo()).toBe(`- [ ] Foo ^ci-foo001${END}`)
    })

    it('puts an item back together that the user had split', async () => {
      const before = `- [ ] Foo bar ^ci-aaaaaa${END}`
      const note = new Note(before, panes)
      note.user((view) => {
        view.cursorAfter('Foo')
        view.enter()
      })
      note.sync('- [ ] Foo\n', '- [ ] Foo ^ci-foo001\n')

      expect(await note.undo()).toBe(before)
    })

    it('leaves no pieces of an item that sync also rewrote', async () => {
      const before = `${A}\n${C}${END}`
      const note = new Note(before, panes)
      note.user(insertAt(A.length, `\n${MILK}`))
      note.sync(MILK, MILK_WITH_ID)
      note.sync('Milk', 'Oat milk, two')

      expect(await note.undo()).toBe(before)
    })
  })

  describe('that removed a line', () => {
    const B = '- [ ] B ^ci-bbbbbb'
    // `undone` is what the undo would put next to where the line was.
    it.each([
      ['between two items', `${A}\n`, `\n${C}${END}`],
      ['at the end of the list', `${A}\n`, END],
      ['at the top of the note', '', `\n${C}${END}`],
      ['below a blank line', 'text\n\n', `\n${C}${END}`],
    ])('leaves the lines next to it as they are, %s', async (_, above, below) => {
      const note = new Note(`${above}${B}${below}`, panes)
      note.user((view) => view.replace('[ ] B', '[x] Bread'))
      note.sync(
        `${above}- [x] Bread ^ci-bbbbbb${below}`,
        (above + below).replace('\n\n-', '\n-').replace(/^\n/, ''),
      )
      const synced = note.text

      expect(await note.undo()).toBe(synced)
      expect(await note.redo()).toBe(synced)
    })

    it('still undoes what the user did to the line below', async () => {
      const note = new Note(`${A}\n${B}\n${C}${END}`, panes)
      note.user((view) => view.replace('C', 'Cake'))
      note.sync(`${B}\n`, '')

      expect(await note.undo()).toBe(`${A}\n${C}${END}`)
    })

    it('does not take back an item that the undo puts on a blank line', async () => {
      const note = new Note(`${A}\n${B}\n${C}${END}`, panes)
      note.user((view) => view.replace(C, ''))
      note.sync(`${B}\n`, '')

      expect(await note.undo()).toBe(`${A}\n${C}${END}`)
    })
  })

  it.each([
    ['without an ID', MILK],
    ['with an ID', MILK_WITH_ID],
  ])('keeps an item that sync added below one %s that the undo removes', async (_, milk) => {
    const note = new Note(`${A}${END}`, panes)
    note.user(insertAt(0, `${MILK}\n`))
    note.sync(MILK, milk)
    note.sync(milk, `${milk}\n${C}`)

    expect(await note.undo()).toBe(`${C}\n${A}${END}`)
    expect(await note.redo()).toBe(`${MILK}\n${C}\n${A}${END}`)
  })

  it('keeps the ID of a line when the undo removes the one below it', async () => {
    const note = new Note(`${A}${END}`, panes)
    note.user(insertAt(A.length, `\n${MILK}`))
    note.sync(MILK, MILK_WITH_ID)
    note.user(insertAt(A.length + 1 + MILK_WITH_ID.length, `\n${C}`))

    expect(await note.undo()).toBe(`${A}\n${MILK_WITH_ID}${END}`)
  })

  it('keeps the added ID of a line when the undo leaves another one behind it', async () => {
    const note = new Note(`${A}${END}`, panes)
    note.user(insertAt(A.length, `\n${MILK}`))
    note.sync(MILK, MILK_WITH_ID)
    const before = note.text
    note.user(insertAt(A.length + 1 + MILK_WITH_ID.length, '\n- [ ] Tea'))
    note.sync('- [ ] Tea', '- [ ] Tea ^ci-tea001')

    expect(await note.undo()).toBe(before)
    expect(await note.undo()).toBe(`${A}${END}`)
  })

  it.each([A, '- Bring these'])(
    'removes an added ID behind %j if the line was deleted and came back in between',
    async (above) => {
      const note = new Note(`${above}${END}`, panes)
      note.user(insertAt(above.length, `\n${MILK}`))
      note.sync(MILK, MILK_WITH_ID)
      const before = note.text
      note.user((view) => view.replace(`\n${MILK_WITH_ID}`, ''))

      expect(await note.undo()).toBe(before)
      expect(await note.undo()).toBe(`${above}${END}`)
    },
  )

  it('lets an undo give a task its ID back', async () => {
    const note = new Note(`${A}\n${C}${END}`, panes)
    note.sync(C, C.replace('[ ]', '[x]'))
    const before = note.text
    note.user((view) => view.replace(' ^ci-aaaaaa', ''))

    expect(await note.undo()).toBe(before)
  })

  it('keeps an item that starts like the line the undo removes', async () => {
    const before = `- [ ] Milk shake ^ci-aaaaaa${END}`
    const note = new Note(before, panes)
    note.sync('[ ]', '[x]')
    note.user(insertAt(before.indexOf('\n'), `\n- [x] Milk`))

    expect(await note.undo()).toBe(before.replace('[ ]', '[x]'))
  })

  it('undoes an edit on the line next to one that sync added', async () => {
    const note = new Note(`${A}${END}`, panes)
    note.user((view) => view.replace('A', 'Apple'))
    note.sync('\n\n^ck-one', `\n${C}\n\n^ck-one`)

    expect(await note.undo()).toBe(`${A}\n${C}${END}`)
  })
})

describe('undo repair', () => {
  it('accepts an undo that gives the state sync wrote', async () => {
    const note = new Note(A, 1)
    note.sync('[ ]', '[-]')
    note.user((view) => view.setState(0, 'x'))

    expect(await note.undo()).toBe('- [-] A ^ci-aaaaaa')
  })

  it('leaves the text of a line that sync never wrote', async () => {
    const note = new Note('- [ab] A ^ci-aaaaaa', 1)
    note.user((view) => view.replace('ab', 'a'))

    expect(await note.undo()).toBe('- [ab] A ^ci-aaaaaa')
  })
})

/** The note after a repair of its first line, which had the state `x` before. */
function repaired(text: string, id = 'ci-a'): string {
  const { doc } = EditorState.create({ doc: text })
  const line = {
    range: { from: 0, to: text.length },
    text: `- [x] A ^${id}`,
    isGone: false,
    isJoined: false,
    isSynced: true,
    isNeighbour: false,
    hasTextAbove: false,
    hasTextBelow: false,
  }
  return repairChanges(doc, [line]).apply(doc).toString()
}

describe('repairChanges', () => {
  it('fills empty brackets', () => {
    expect(repaired('- [] A ^ci-a')).toBe('- [x] A ^ci-a')
  })

  it.each(['- [ab] A ^ci-other', '- [ab] A', '- A ^ci-a', '- [a](link) [b] A ^ci-a'])(
    'leaves %j alone',
    (text) => {
      expect(repaired(text)).toBe(text)
    },
  )
})
