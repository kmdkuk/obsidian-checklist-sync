import { describe, expect, it } from 'vitest'
import { mergeState, type StateOccurrence } from './state_merge.js'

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
