import { type ChangeSpec, EditorState, type Transaction } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorNote } from './editor_entry.js'
import { type EditorHandle, OpenEditors } from './open_editors.js'
import { stateEdits } from './state_writer.js'

const NOTE = '- [ ] A ^ci-a\n- [ ] B ^ci-b'

/** Stands in for an `EditorView`, which needs a DOM. The state and the transactions are real. */
class FakeView implements EditorHandle {
  state: EditorState
  note: EditorNote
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

  /** Take over the text of another pane as Obsidian does: a single change that spans every edit. */
  copyFrom(other: FakeView): void {
    this.edit({ from: 0, to: this.state.doc.length, insert: other.text }, 'set')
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
    return this.editors.write(path, (text) => stateEdits(text, new Map([[id, state]])))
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

  it('does not report the copy of its write in another pane', () => {
    const first = workspace.open()
    const second = workspace.open()
    workspace.sync('a.md', 'ci-a', 'x')
    second.copyFrom(first)

    expect(workspace.edited).toEqual([])
  })

  it('does not report one copy of two quick writes', () => {
    const first = workspace.open()
    const second = workspace.open()
    workspace.sync('a.md', 'ci-a', 'x')
    workspace.sync('a.md', 'ci-b', 'x')
    second.copyFrom(first)

    expect(workspace.edited).toEqual([])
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

  it('reports an edit in another pane to the text of a write it already has', () => {
    const first = workspace.open()
    const second = workspace.open()
    workspace.sync('a.md', 'ci-a', 'x')
    second.copyFrom(first)
    second.note = { path: 'a.md', isEditing: false }
    second.setState(0, ' ')
    second.note = { path: 'a.md', isEditing: true }

    second.setState(0, 'x')

    expect(workspace.edited).toEqual(['a.md'])
  })

  it('expects no copy in another pane when a second quick write restores its text', () => {
    workspace.open()
    const second = workspace.open()
    workspace.sync('a.md', 'ci-a', 'x')
    workspace.sync('a.md', 'ci-a', ' ')

    second.setState(0, 'x')

    expect(workspace.edited).toEqual(['a.md'])
  })

  it('gives no time to the line below a deleted one', () => {
    const view = workspace.open('a.md', `heading\n- [ ] B ^ci-b\n- [ ] B ^ci-b`)
    view.setState(2, 'x')
    vi.setSystemTime(100)
    view.edit({ from: 0, to: 'heading\n'.length })

    expect(workspace.lineTimes()).toEqual(new Map([[1, 50]]))
  })

  it('keeps the state it wrote when the user undoes an older change', async () => {
    const view = workspace.open()
    const toggle = view.setState(0, 'x')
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
