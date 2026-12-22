import { describe, expect, it } from 'vitest'
import { applyStateEdits, stateEdits } from './state_writer.js'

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

  it('leave occurrences that may not be replaced, and return edits in line order', () => {
    const note = '- [/] A ^ci-a\n- [ ] B ^ci-b\n- [ ] A ^ci-a'
    const states = new Map([
      ['ci-a', 'x'],
      ['ci-b', 'x'],
    ])

    expect(stateEdits(note, states, (_id, state) => state === ' ')).toEqual([
      { line: 1, from: 3, to: 4, state: 'x' },
      { line: 2, from: 3, to: 4, state: 'x' },
    ])
  })
})
