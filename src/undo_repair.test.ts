import { type ChangeSet, type ChangeSpec, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { applyStateEdits } from './state_writer.js'
import { withMovedLines } from './line_positions.js'
import { repairEdits, statesAt, syncedLinesAt } from './undo_repair.js'

/** Change the state on the first line, `length` UTF-16 units long. */
function setState(state: string, length = 1): ChangeSpec {
  return { from: 3, to: 3 + length, insert: state }
}

interface Undone {
  /** The note after the undo step and the repair. */
  readonly text: string
  /** The step that reverts the undo, moved past the repair, as the history keeps it. */
  readonly redo: ChangeSet
  readonly state: EditorState
}

/** Apply an undo or redo step and repair the lines, by number, that sync wrote. */
function applyStep(state: EditorState, step: ChangeSet, syncedLines: readonly number[]): Undone {
  const tr = state.update({ changes: step })
  const synced = syncedLinesAt(state.doc, syncedLines)
  const before = withMovedLines(statesAt(state.doc, synced), tr)
  const edits = repairEdits(tr.newDoc, before)
  const repair = tr.state.update({
    changes: edits.map(({ line, from, to, state: insert }) => {
      const start = tr.newDoc.line(line + 1).from
      return { from: start + from, to: start + to, insert }
    }),
  })
  const text = applyStateEdits(tr.newDoc.toString(), edits)
  return { text, redo: step.invert(state.doc).map(repair.changes), state: repair.state }
}

/** The user changes a note, then sync does, then the user undoes: history without a real one. */
function undoAfterSync(doc: string, user: ChangeSpec, sync: ChangeSpec): Undone {
  const start = EditorState.create({ doc })
  const edited = start.update({ changes: user })
  const synced = edited.state.update({ changes: sync })
  return applyStep(synced.state, edited.changes.invert(start.doc).map(synced.changes), [0])
}

describe('undo repair', () => {
  it('keeps the state sync wrote over a change by the user', () => {
    expect(undoAfterSync('- [ ] A ^ci-a', setState('x'), setState('-')).text).toBe('- [-] A ^ci-a')
  })

  it('keeps it on redo as well', () => {
    const undone = undoAfterSync('- [ ] A ^ci-a', setState('x'), setState('-'))

    expect(applyStep(undone.state, undone.redo, [0]).text).toBe('- [-] A ^ci-a')
  })

  it('handles states of two UTF-16 units', () => {
    expect(undoAfterSync('- [🔥] A ^ci-a', setState('x', 2), setState('🎉')).text).toBe(
      '- [🎉] A ^ci-a',
    )
  })

  it('lets a second undo revert an older edit elsewhere', () => {
    const start = EditorState.create({ doc: '- [ ] A ^ci-a\nold' })
    const older = start.update({ changes: { from: 14, to: 17, insert: 'new' } })
    const toggle = older.state.update({ changes: setState('x') })
    const sync = toggle.state.update({ changes: setState('-') })
    const undoToggle = toggle.changes.invert(older.newDoc).map(sync.changes)
    const first = applyStep(sync.state, undoToggle, [0])
    expect(first.text).toBe('- [-] A ^ci-a\nnew')

    // The repair left the brackets one character long, so the older position is still right.
    const second = applyStep(first.state, older.changes.invert(start.doc), [0])

    expect(second.text).toBe('- [-] A ^ci-a\nold')
  })

  it('accepts an undo that gives another valid state', () => {
    const start = EditorState.create({ doc: '- [-] A ^ci-a' })
    const toggle = start.update({ changes: setState('x') })

    expect(applyStep(toggle.state, toggle.changes.invert(start.doc), [0]).text).toBe(
      '- [-] A ^ci-a',
    )
  })

  it('leaves the text of a line that sync never wrote', () => {
    const start = EditorState.create({ doc: '- [ab] A ^ci-a' })
    const fix = start.update({ changes: { from: 4, to: 5 } })

    expect(applyStep(fix.state, fix.changes.invert(start.doc), []).text).toBe('- [ab] A ^ci-a')
  })
})

/** The note after a repair of its first line, which had the state `x` before. */
function repaired(text: string, id = 'ci-a'): string {
  const { doc } = EditorState.create({ doc: text })
  return applyStateEdits(text, repairEdits(doc, [{ pos: 0, id, state: 'x' }]))
}

describe('repairEdits', () => {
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
