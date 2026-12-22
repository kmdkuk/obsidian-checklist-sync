import { describe, expect, it } from 'vitest'
import { parseNote } from './checklist_parser.js'
import { applyDecision } from './checklist_writer.js'
import { itemLines } from './state_writer.js'

/** Write new states, and nothing else, to a note. */
function setStates(markdown: string, states: Readonly<Record<string, string>>): string {
  const contents = new Map(
    itemLines(parseNote(markdown)).flatMap(({ id, content }) => {
      const state = states[id]
      return state === undefined ? [] : [[id, { ...content, state }] as const]
    }),
  )
  return applyDecision(markdown, { items: contents, checklists: new Map() })
}

/** `ci-a` as an item, then as a mirror: repeated, in another checklist and outside of any. */
function everyPlace(state: string): string {
  return [
    `- [${state}] A ^ci-a`,
    `- [${state}] A ^ci-a`,
    '- [ ] Other ^ci-b',
    '',
    '^ck-a',
    '',
    `- [${state}] A ^ci-a`,
    '',
    '^ck-b',
    '',
    `- [${state}] A ^ci-a`,
    '- [ ] No ID',
  ].join('\n')
}

/** CRLF and LF endings, an ordered marker, a tab indent and wide spaces. */
function oddFormatting(state: string): string {
  return `# T\r\n1)  [${state}]  One ^ci-a  \r\n\t* [${state}] Two ^ci-b\n\r\n^ck-a\r\n`
}

describe('a write of states', () => {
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

    expect(setStates(note, { 'ci-a': 'x' })).toBe(note)
  })
})

describe('itemLines', () => {
  it('lists items and mirrors with an ID in document order', () => {
    const note = '- [ ] M ^ci-m\n\n- [x] A ^ci-a\n- [ ] No ID\n\n^ck-a\n\n- [ ] A ^ci-a'

    expect(itemLines(parseNote(note)).map(({ id, line }) => [id, line])).toEqual([
      ['ci-m', 0],
      ['ci-a', 2],
      ['ci-a', 7],
    ])
  })
})
