import { Transaction } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Workspace } from './open_editors_fixture.js'

const NOTE = '- [ ] A ^ci-a\n- [ ] B ^ci-b'

describe('OpenEditors', () => {
  let workspace: Workspace

  beforeEach(() => {
    vi.useFakeTimers({ now: 50 })
    workspace = new Workspace(NOTE)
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

  it('keeps what it knows about a note that is renamed', async () => {
    const view = workspace.open()
    view.replace('A', 'Apple')
    workspace.editors.write('a.md', (text) => text.replace('Apple', 'Pear'))
    view.setState(1, 'x')
    const { lineTimes, editedAt } = workspace.editors.read('a.md') ?? {}

    workspace.rename('a.md', 'b.md')
    workspace.editors.noteMoved('a.md', 'b.md')

    expect(workspace.editors.read('b.md')).toMatchObject({ lineTimes, editedAt })
    await view.undo()
    await view.undo()
    expect(view.text).toBe(NOTE.replace('A', 'Pear'))
  })

  it('keeps it also if the note is edited before Obsidian reports the rename', async () => {
    const view = workspace.open()
    view.replace('A', 'Apple')
    workspace.editors.write('a.md', (text) => text.replace('Apple', 'Pear'))

    workspace.rename('a.md', 'b.md')
    view.setState(1, 'x')
    workspace.editors.noteMoved('a.md', 'b.md')

    expect(workspace.edited).toEqual(['a.md', 'b.md'])
    await view.undo()
    await view.undo()
    expect(view.text).toBe(NOTE.replace('A', 'Pear'))
  })

  it('forgets what it knows about a note that is deleted', () => {
    const view = workspace.open()
    view.setState(1, 'x')

    workspace.editors.noteMoved('a.md')

    expect(workspace.editors.read('a.md')?.editedAt).toBeUndefined()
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
