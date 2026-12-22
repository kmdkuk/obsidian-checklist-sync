import { describe, expect, it } from 'vitest'
import type { BodyLine } from './checklist_parser.js'
import { MIRROR, type Place } from './content_equality.js'
import {
  type BodyOccurrence,
  isBodyChanged,
  mergeBody,
  mergeState,
  type StateOccurrence,
} from './state_merge.js'

function at(path: string, state: string, time = 1, line = 0): StateOccurrence {
  return { path, line, state, time }
}

describe('mergeState', () => {
  it('returns undefined without occurrences', () => {
    expect(mergeState(' ', [])).toBeUndefined()
  })

  it('keeps the base state if nothing changed', () => {
    expect(mergeState('x', [at('a.md', 'x'), at('b.md', 'x')])?.state).toBe('x')
  })

  it('takes the only changed state, even if it is older', () => {
    expect(mergeState(' ', [at('a.md', 'x', 1), at('b.md', ' ', 9)])?.state).toBe('x')
  })

  it('takes a state that two occurrences changed to', () => {
    const merged = mergeState(' ', [at('a.md', 'x'), at('b.md', 'x'), at('c.md', ' ', 9)])

    expect(merged?.state).toBe('x')
    expect(merged?.ambiguousIn).toBeUndefined()
  })

  it('takes the newest of two different changes', () => {
    expect(mergeState(' ', [at('a.md', 'x', 1), at('b.md', '-', 2)])?.state).toBe('-')
  })

  it('takes the path that sorts first if the times are equal', () => {
    const merged = mergeState(' ', [at('b.md', '-'), at('a.md', 'x')])

    expect(merged?.winner.path).toBe('a.md')
    expect(merged?.ambiguousIn).toBeUndefined()
  })

  it('takes the higher line of one note if the times are equal, and says so', () => {
    const merged = mergeState(' ', [at('a.md', '-', 1, 5), at('a.md', 'x', 1, 2)])

    expect(merged).toMatchObject({ state: 'x', winner: { line: 2 }, ambiguousIn: 'a.md' })
  })

  it('is not ambiguous if one line of the note was edited later', () => {
    const merged = mergeState(' ', [at('a.md', '-', 2, 5), at('a.md', 'x', 1, 2)])

    expect(merged?.state).toBe('-')
    expect(merged?.ambiguousIn).toBeUndefined()
  })

  it('takes the newest occurrence without a base', () => {
    expect(mergeState(undefined, [at('a.md', 'x', 1), at('b.md', ' ', 2)])?.state).toBe(' ')
  })

  it.each([
    ['x', 'X'],
    ['-', '/'],
    [' ', '?'],
  ])('treats %j and %j as different states', (base, changed) => {
    expect(mergeState(base, [at('a.md', base, 9), at('b.md', changed)])?.state).toBe(changed)
  })
})

describe('mergeState with occurrences that are behind', () => {
  const behind = { ...at('b.md', ' ', 9), isBehind: true }

  it('keeps the base state if nothing else changed', () => {
    expect(mergeState('x', [at('a.md', 'x'), behind])).toMatchObject({ state: 'x' })
    expect(mergeState('x', [behind])).toMatchObject({ state: 'x' })
  })

  it('takes an older change over them', () => {
    expect(mergeState('x', [at('a.md', '-', 1), behind])?.state).toBe('-')
  })
})

const TOP: Place = { kind: 'item', depth: 0 }

function note(depth: number, text = 'note'): BodyLine {
  return { kind: 'bullet', depth, text }
}

function content(text: string, ...lines: readonly BodyLine[]) {
  return { state: ' ', text, lines }
}

function body(
  path: string,
  text: string,
  {
    time = 1,
    line = 0,
    lines = [],
    ...rest
  }: Partial<BodyOccurrence> & {
    readonly lines?: readonly BodyLine[]
  } = {},
): BodyOccurrence {
  return { path, line, time, place: TOP, content: content(text, ...lines), ...rest }
}

function mirror(text: string, options: Parameters<typeof body>[2] = {}): BodyOccurrence {
  return body('m.md', text, { place: MIRROR, time: 9, ...options })
}

describe('mergeBody', () => {
  const base = content('A')

  it('keeps the base if nothing changed', () => {
    expect(mergeBody(base, [body('a.md', 'A')])?.body).toEqual(base)
  })

  it('takes the only change, even if it is older', () => {
    expect(mergeBody(base, [body('a.md', 'B'), body('b.md', 'A', { time: 9 })])?.body.text).toBe(
      'B',
    )
  })

  it('takes the newest of two changes', () => {
    expect(mergeBody(base, [body('a.md', 'B'), body('b.md', 'C', { time: 2 })])?.body.text).toBe(
      'C',
    )
  })

  it('says so if it cannot tell which line of a note is newer', () => {
    const merged = mergeBody(base, [body('a.md', 'C', { line: 5 }), body('a.md', 'B')])

    expect(merged).toMatchObject({ body: { text: 'B' }, ambiguousIn: 'a.md' })
  })

  it('takes the newest without a base', () => {
    expect(
      mergeBody(undefined, [body('a.md', 'A'), body('b.md', 'B', { time: 2 })])?.body.text,
    ).toBe('B')
  })

  it('does not take the old text of an occurrence that is behind', () => {
    expect(mergeBody(base, [body('b.md', 'old', { own: content('old') })])?.body.text).toBe('A')
    expect(mergeBody(base, [body('b.md', 'new', { own: content('old') })])?.body.text).toBe('new')
  })

  it('does not take the lines of a mirror that is behind for a change', () => {
    const own = content('A', note(-1, 'old'))
    const occurrence = body('b.md', 'A', { own, place: MIRROR, lines: [note(1, 'old')] })

    expect(mergeBody(content('A', note(-1)), [occurrence])?.body.lines).toEqual([note(-1)])
  })

  it('keeps the depths of the lines when a mirror changes only the text', () => {
    const occurrence = body('b.md', 'B', { place: MIRROR, lines: [note(1)] })

    expect(mergeBody(content('A', note(-1)), [occurrence])?.body).toEqual({
      text: 'B',
      lines: [note(-1)],
    })
  })

  describe('with a mirror that lacks lines', () => {
    const known = content('A', note(1, 'nested'), note(0, 'below'))

    it.each([
      ['no lines', []],
      ['only the lines above the first one that is not nested', [note(1, 'nested')]],
    ])('does not take %s for a change', (_, lines) => {
      expect(isBodyChanged(known, mirror('A', { lines }))).toBe(false)
      expect(mergeBody(known, [mirror('B', { lines })])?.body).toEqual({
        text: 'B',
        lines: known.lines,
      })
    })

    it('compares a mirror that is behind with its own old lines too', () => {
      const own = content('old', note(1, 'was nested'), note(0, 'was below'))
      const lines = [note(1, 'was nested')]

      expect(isBodyChanged(known, mirror('old', { own, lines }))).toBe(false)
      expect(mergeBody(known, [mirror('new', { own, lines })])?.body).toEqual({
        text: 'new',
        lines: known.lines,
      })
    })

    it.each([
      ['edited', [note(1, 'edited'), note(1, 'below')]],
      ['added', [note(1, 'nested'), note(1, 'below'), note(1, 'new')]],
      ['removed', [note(1, 'below')]],
    ])('takes a line that was %s for a change', (_, lines) => {
      expect(mergeBody(known, [mirror('A', { lines })])?.body.lines).toEqual(lines)
    })

    it('removes the lines when a list item loses all of them', () => {
      expect(mergeBody(known, [body('a.md', 'A')])?.body.lines).toEqual([])
    })

    it('takes the lines of the newest list item without a base', () => {
      const merged = mergeBody(undefined, [
        body('a.md', 'A', { lines: [note(0, 'old')] }),
        body('b.md', 'A', { lines: [note(0, 'newer')], time: 2 }),
        body('c.md', 'A', { lines: [note(1, 'mirror')], time: 3, place: MIRROR }),
        mirror('B'),
      ])

      expect(merged?.body).toEqual({ text: 'B', lines: [note(0, 'newer')] })
    })

    it('takes the lines of the newest mirror that has some without a base or a list item', () => {
      const merged = mergeBody(undefined, [
        body('a.md', 'A', { lines: [note(1, 'old')], place: MIRROR }),
        body('b.md', 'A', { lines: [note(1, 'newer')], time: 2, place: MIRROR }),
        mirror('B'),
      ])

      expect(merged?.body).toEqual({ text: 'B', lines: [note(1, 'newer')] })
    })
  })
})
