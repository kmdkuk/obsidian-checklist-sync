import { type ChangeSpec, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { type LineTime, mapLineTimes, timesByLine, withEditedLines } from './line_times.js'

const NOTE = 'one\ntwo\nthree'

function edit(
  state: EditorState,
  times: readonly LineTime[],
  changes: ChangeSpec,
  time: number,
): { state: EditorState; times: readonly LineTime[] } {
  const tr = state.update({ changes })
  const mapped = mapLineTimes(times, tr.changes, tr.newDoc)
  return { state: tr.state, times: withEditedLines(mapped, tr.changes, tr.newDoc, time) }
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
    const times = mapLineTimes(
      [
        { pos: 0, time: 5 },
        { pos: 4, time: 1 },
      ],
      tr.changes,
      tr.newDoc,
    )

    expect(timesByLine(times, tr.newDoc)).toEqual(new Map([[0, 5]]))
  })
})
