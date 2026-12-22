import { type ChangeSpec, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { withMovedLines } from './line_positions.js'
import { type LineTime, timesByLine, withEditedLines } from './line_times.js'

const NOTE = 'one\ntwo\nthree'

function edit(
  state: EditorState,
  times: readonly LineTime[],
  changes: ChangeSpec,
  time: number,
): { state: EditorState; times: readonly LineTime[] } {
  const tr = state.update({ changes })
  return { state: tr.state, times: withEditedLines(withMovedLines(times, tr), tr, time) }
}

describe('line times', () => {
  const start = EditorState.create({ doc: NOTE })

  it('record the edited line only', () => {
    const { state, times } = edit(start, [], { from: 5, to: 6, insert: 'x' }, 1)

    expect(timesByLine(times, state.doc)).toEqual(new Map([[1, 1]]))
  })

  it('keep the newest time of a line', () => {
    const first = edit(start, [], { from: 5, insert: 'x' }, 1)
    const second = edit(first.state, first.times, { from: 6, insert: 'y' }, 2)

    expect(timesByLine(second.times, second.state.doc)).toEqual(new Map([[1, 2]]))
  })

  it('record every line of a change over several lines', () => {
    const { state, times } = edit(start, [], { from: 0, to: 5, insert: 'a\nb' }, 1)

    expect(Array.from(timesByLine(times, state.doc).keys())).toEqual([0, 1])
  })

  it('move with the lines when lines are added above', () => {
    const first = edit(start, [], { from: 9, insert: 'x' }, 1)
    const second = edit(first.state, first.times, { from: 0, insert: 'zero\n' }, 2)

    expect(timesByLine(second.times, second.state.doc).get(3)).toBe(1)
  })

  it('take the newest time when lines are joined', () => {
    const tr = start.update({ changes: { from: 3, to: 4 } })
    const times = withMovedLines(
      [
        { pos: 0, time: 5 },
        { pos: 4, time: 1 },
      ],
      tr,
    )

    expect(timesByLine(times, tr.newDoc)).toEqual(new Map([[0, 5]]))
  })

  it('drop with a deleted line instead of moving to the next one', () => {
    const first = edit(start, [], { from: 5, insert: 'x' }, 1)
    const second = edit(first.state, first.times, { from: 4, to: 9 }, 2)

    expect(second.state.doc.toString()).toBe('one\nthree')
    expect(timesByLine(second.times, second.state.doc)).toEqual(new Map())
  })

  it('drop with a deleted last line instead of moving to the line above', () => {
    const first = edit(start, [], { from: 9, insert: 'x' }, 1)
    const second = edit(first.state, first.times, { from: 7, to: 14 }, 2)

    expect(second.state.doc.toString()).toBe('one\ntwo')
    expect(timesByLine(second.times, second.state.doc)).toEqual(new Map())
  })

  it('record a line whose whole text is replaced or deleted', () => {
    const replaced = edit(start, [], { from: 4, to: 7, insert: 'new' }, 1)
    const emptied = edit(start, [], { from: 4, to: 7 }, 1)

    expect(timesByLine(replaced.times, replaced.state.doc)).toEqual(new Map([[1, 1]]))
    expect(timesByLine(emptied.times, emptied.state.doc)).toEqual(new Map([[1, 1]]))
  })
})
