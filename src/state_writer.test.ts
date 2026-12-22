import { describe, expect, it } from 'vitest'
import { applyStateEdits, stateEdits, statesById } from './state_writer.js'

function setStates(markdown: string, states: Readonly<Record<string, string>>): string {
  return applyStateEdits(markdown, stateEdits(markdown, new Map(Object.entries(states))))
}

/** Item `ci-a` as a list item, and as a mirror in every place one can be. */
function everyPlace(state: string): string {
  return [
    `- [${state}] Own ^ci-a`,
    `- [${state}] Repeated ^ci-a`,
    '- [ ] Other ^ci-b',
    '',
    '^ck-a',
    '',
    `- [${state}] In another checklist ^ci-a`,
    '',
    '^ck-b',
    '',
    `- [${state}] Outside ^ci-a`,
    '- [ ] No ID',
  ].join('\n')
}

/** CRLF and LF endings, an ordered marker, a tab indent and wide spaces. */
function oddFormatting(state: string): string {
  return `# T\r\n1)  [${state}]  One ^ci-a  \r\n\t* [${state}] Two ^ci-b\n\r\n^ck-a\r\n`
}

describe('stateEdits and applyStateEdits', () => {
  it('set list items, and mirrors in and outside of lists', () => {
    expect(setStates(everyPlace(' '), { 'ci-a': 'x' })).toBe(everyPlace('x'))
  })

  it('keep line endings, markers and indentation', () => {
    expect(setStates(oddFormatting(' '), { 'ci-a': '-', 'ci-b': '-' })).toBe(oddFormatting('-'))
  })

  it('replace a state of two UTF-16 units', () => {
    expect(setStates('- [🔥] A ^ci-a', { 'ci-a': 'x' })).toBe('- [x] A ^ci-a')
    expect(setStates('- [x] A ^ci-a', { 'ci-a': '🔥' })).toBe('- [🔥] A ^ci-a')
  })

  it('skip a copy with an invalid item ID, and an invalid mirror', () => {
    const note = '- [ ] A ^ci-a\n- [ ] B ^ci-b_\n\n^ck-a\n\n- [ ] A ^ci-a\n\n- [ ] C ^ci-a_'

    expect(setStates(note, { 'ci-a': 'x', 'ci-b': 'x' })).toBe(
      '- [ ] A ^ci-a\n- [ ] B ^ci-b_\n\n^ck-a\n\n- [x] A ^ci-a\n\n- [ ] C ^ci-a_',
    )
  })

  it('make no edit where the state already matches', () => {
    const note = '- [x] A ^ci-a'

    expect(stateEdits(note, new Map([['ci-a', 'x']]))).toEqual([])
    expect(applyStateEdits(note, [])).toBe(note)
  })

  it('leave occurrences with another state than before, and return edits in line order', () => {
    const note = '- [ ] A ^ci-a\n- [ ] B ^ci-b\n- [ ] A ^ci-a'
    const states = new Map([
      ['ci-a', '-'],
      ['ci-b', '-'],
    ])
    const readStates = new Map([
      ['ci-a', [' ', 'x']],
      ['ci-b', [' ']],
    ])

    expect(stateEdits(note, states, readStates)).toEqual([
      { line: 0, from: 3, to: 4, state: '-' },
      { line: 1, from: 3, to: 4, state: '-' },
    ])
  })

  it('leave an item that had another number of occurrences before', () => {
    const readStates = statesById([{ id: 'ci-a', state: ' ' }])

    expect(
      stateEdits('- [ ] A ^ci-a\n- [ ] A ^ci-a', new Map([['ci-a', 'x']]), readStates),
    ).toEqual([])
  })
})
