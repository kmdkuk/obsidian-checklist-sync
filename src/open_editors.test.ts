import { type ChangeSpec, EditorState, Transaction } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorNote } from './editor_entry.js'
import { type EditorHandle, OpenEditors } from './open_editors.js'
import { applyStateEdits, stateEdits } from './state_writer.js'

const NOTE = '- [ ] A ^ci-a\n- [ ] B ^ci-b'

/** Stands in for an `EditorView`, which needs a DOM. The state and the transactions are real. */
class FakeView implements EditorHandle {
  state: EditorState
  note: EditorNote
  /** The last transaction, if any. */
  last: Transaction | undefined
  private readonly editors: OpenEditors

  constructor(editors: OpenEditors, text: string, path: string) {
    this.editors = editors
    this.state = EditorState.create({ doc: text })
    this.note = { path, isEditing: true }
  }

  get text(): string {
    return this.state.doc.toString()
  }

  dispatch(transaction: Transaction): void {
    this.state = transaction.state
    this.last = transaction
    this.editors.updated(this, {
      changes: transaction.changes,
      docChanged: transaction.docChanged,
      startState: transaction.startState,
      state: transaction.state,
      transactions: [transaction],
    })
  }

  edit(changes: ChangeSpec, userEvent = 'input'): Transaction {
    const transaction = this.state.update({ changes, userEvent })
    this.dispatch(transaction)
    return transaction
  }

  /** Set the state character of a line. */
  setState(line: number, state: string): Transaction {
    const from = this.state.doc.line(line + 1).from + '- ['.length
    return this.edit({ from, to: from + 1, insert: state })
  }
}

class Workspace {
  /** Paths the editors reported as edited by the user. */
  readonly edited: string[] = []
  readonly editors: OpenEditors
  private readonly views: FakeView[] = []

  constructor() {
    this.editors = new OpenEditors(
      (state) => this.views.find((view) => view.state === state)?.note,
      (path) => this.edited.push(path),
    )
  }

  open(path = 'a.md', text = NOTE): FakeView {
    const view = new FakeView(this.editors, text, path)
    this.views.push(view)
    this.editors.opened(view)
    return view
  }

  /** Let sync write a state to a note. */
  sync(path: string, id: string, state: string): boolean {
    return this.editors.write(path, (text) =>
      applyStateEdits(text, stateEdits(text, new Map([[id, state]]))),
    )
  }

  lineTimes(path = 'a.md'): ReadonlyMap<number, number> | undefined {
    return this.editors.read(path)?.lineTimes
  }
}

describe('OpenEditors', () => {
  let workspace: Workspace

  beforeEach(() => {
    vi.useFakeTimers({ now: 50 })
    workspace = new Workspace()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads and writes only notes that are open for editing', () => {
    const view = workspace.open()
    expect(workspace.sync('b.md', 'ci-a', 'x')).toBe(false)
    expect(workspace.sync('a.md', 'ci-a', 'x')).toBe(true)
    expect(workspace.editors.read('a.md')?.text).toBe('- [x] A ^ci-a\n- [ ] B ^ci-b')

    view.note = { path: 'a.md', isEditing: false }

    expect(workspace.editors.read('a.md')).toBeUndefined()
    expect(workspace.sync('a.md', 'ci-a', '-')).toBe(false)
  })

  it('finds the open notes with an ID', () => {
    workspace.open('a.md')
    workspace.open('b.md', '- [ ] C ^ci-c')

    expect(workspace.editors.pathsWith(new Set(['ci-c']))).toEqual(['b.md'])
  })

  it('reports an edit by the user with the time of its line', () => {
    workspace.open().setState(1, 'x')

    expect(workspace.edited).toEqual(['a.md'])
    expect(workspace.lineTimes()).toEqual(new Map([[1, 50]]))
  })

  it('remembers when the user last edited the note, also if a line was removed', () => {
    const view = workspace.open()
    expect(workspace.editors.read('a.md')?.editedAt).toBeUndefined()
    view.edit({ from: 0, to: '- [ ] A ^ci-a\n'.length })
    vi.setSystemTime(100)
    workspace.sync('a.md', 'ci-b', 'x')

    expect(workspace.editors.read('a.md')).toMatchObject({ editedAt: 50, lineTimes: new Map() })

    view.note = { path: 'b.md', isEditing: true }
    view.edit({ from: 0, to: view.text.length, insert: NOTE }, 'set')
    expect(workspace.editors.read('b.md')?.editedAt).toBeUndefined()
  })

  it('writes whole lines without moving the times of the others', () => {
    const view = workspace.open()
    view.setState(1, 'x')
    workspace.editors.write('a.md', () => '- [ ] New ^ci-c\n- [ ] A ^ci-a\n- [x] B ^ci-b')

    expect(workspace.lineTimes()).toEqual(new Map([[2, 50]]))
    expect(workspace.edited).toEqual(['a.md'])
  })

  it('writes nothing if the edit throws', () => {
    const view = workspace.open()

    expect(() =>
      workspace.editors.write('a.md', () => {
        throw new Error('outdated')
      }),
    ).toThrow('outdated')
    expect(view.text).toBe(NOTE)
  })

  it('knows the IDs in the notes that are open for editing', () => {
    workspace.open('a.md')
    workspace.open('b.md', '- [ ] C ^ci-c').note = { path: 'b.md', isEditing: false }

    expect(workspace.editors.usedIds()).toEqual(new Set(['ci-a', 'ci-b']))
  })

  it('does not report its own write', () => {
    workspace.open()
    workspace.sync('a.md', 'ci-a', 'x')

    expect(workspace.edited).toEqual([])
    expect(workspace.lineTimes()).toEqual(new Map())
  })

  it('does not report the loading of another note', () => {
    const view = workspace.open()
    view.note = { path: 'b.md', isEditing: true }
    view.edit({ from: 0, to: NOTE.length, insert: '- [ ] C ^ci-c' }, 'set')

    expect(workspace.edited).toEqual([])
    expect(workspace.lineTimes('b.md')).toEqual(new Map())
  })

  it('writes to every pane of a note without reporting it', () => {
    const first = workspace.open()
    const second = workspace.open()
    const other = workspace.open('b.md')
    workspace.sync('a.md', 'ci-a', 'x')

    expect([first.text, second.text]).toEqual(Array(2).fill('- [x] A ^ci-a\n- [ ] B ^ci-b'))
    expect(other.text).toBe(NOTE)
    expect(workspace.edited).toEqual([])
    expect(workspace.lineTimes()).toEqual(new Map())
  })

  it('keeps its write out of the undo history of every pane', () => {
    const views = [workspace.open(), workspace.open()]
    workspace.sync('a.md', 'ci-a', 'x')

    expect(views.map((view) => view.last?.annotation(Transaction.addToHistory))).toEqual([
      false,
      false,
    ])
  })

  it('writes to no pane if the edit does not fit the text of one of them', () => {
    const first = workspace.open()
    const second = workspace.open()
    // Obsidian has not copied this edit to the first pane yet.
    second.edit({ from: 0, insert: 'new\n' })

    expect(() =>
      workspace.editors.write('a.md', (text) => {
        if (text !== NOTE) {
          throw new Error('outdated')
        }
        return 'written'
      }),
    ).toThrow('outdated')
    expect([first.text, second.text]).toEqual([NOTE, `new\n${NOTE}`])
  })

  it('leaves a pane in Reading view to Obsidian', () => {
    const reading = workspace.open()
    reading.note = { path: 'a.md', isEditing: false }
    const editing = workspace.open()

    expect(workspace.sync('a.md', 'ci-a', 'x')).toBe(true)
    expect(reading.text).toBe(NOTE)
    expect(editing.text).toBe('- [x] A ^ci-a\n- [ ] B ^ci-b')
  })

  it('reports an edit back to the text of its last write', () => {
    const view = workspace.open()
    workspace.sync('a.md', 'ci-a', 'x')
    workspace.editors.closed(view)
    // Meanwhile the file went back to the old state, which no editor saw.
    workspace.open().setState(0, 'x')

    expect(workspace.edited).toEqual(['a.md'])
    expect(workspace.lineTimes()).toEqual(new Map([[0, 50]]))
  })

  it('gives no time to the line below a deleted one', () => {
    const view = workspace.open('a.md', `heading\n- [ ] B ^ci-b\n- [ ] B ^ci-b`)
    view.setState(2, 'x')
    vi.setSystemTime(100)
    view.edit({ from: 0, to: 'heading\n'.length })

    expect(workspace.lineTimes()).toEqual(new Map([[1, 50]]))
  })

  it.each([0, 1])('keeps the state it wrote when the user undoes in pane %i', async (pane) => {
    const views = [workspace.open(), workspace.open()] as const
    const [view, other] = pane === 0 ? views : ([views[1], views[0]] as const)
    const toggle = view.setState(0, 'x')
    // As Obsidian copies it.
    other.setState(0, 'x')
    const undo = toggle.changes.invert(toggle.startState.doc)
    const synced = view.state
    workspace.sync('a.md', 'ci-a', '-')
    const write = synced.changes({ from: 3, to: 4, insert: '-' })

    view.edit(undo.map(write), 'undo')
    expect(view.text).toContain('- [- ] A')
    await Promise.resolve()

    expect(view.text).toBe('- [-] A ^ci-a\n- [ ] B ^ci-b')
  })

  it('does not repair a line that moved up to where it wrote', async () => {
    const view = workspace.open('a.md', '- [ ] A ^ci-a\n- [ab] B ^ci-b')
    workspace.sync('a.md', 'ci-a', 'x')
    view.edit({ from: 0, to: '- [ ] A ^ci-a\n'.length })
    const fix = view.edit({ from: 4, to: 5 })
    view.edit(fix.changes.invert(fix.startState.doc), 'undo')
    await Promise.resolve()

    expect(view.text).toBe('- [ab] B ^ci-b')
  })

  it('does not repair a copy of the item that moved up to where it wrote', async () => {
    const view = workspace.open('a.md', '- [ ] A ^ci-a\n- [ab] A ^ci-a')
    workspace.sync('a.md', 'ci-a', 'x')
    view.edit({ from: 0, to: '- [ ] A ^ci-a\n'.length })
    const fix = view.edit({ from: 4, to: 5 })
    view.edit(fix.changes.invert(fix.startState.doc), 'undo')
    await Promise.resolve()

    expect(view.text).toBe('- [ab] A ^ci-a')
  })

  it('does nothing after an undo if the editor was closed', async () => {
    const view = workspace.open()
    workspace.sync('a.md', 'ci-a', '-')
    view.edit({ from: 4, insert: 'x' }, 'undo')
    workspace.editors.closed(view)
    await Promise.resolve()

    expect(view.text).toContain('- [-x] A')
  })
})
