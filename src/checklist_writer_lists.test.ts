import { describe, expect, it } from 'vitest'
import { parseNote } from './checklist_parser.js'
import { applyDecision } from './checklist_writer.js'
import {
  applyChecklist,
  applyMirror,
  bullet,
  checklist,
  continuation,
  item,
  itemOwner,
  rewrite,
} from './checklist_writer_fixture.js'
import { checklistOf } from './content_equality.js'

describe('applyDecision in place', () => {
  it('replaces only the state, or only the text', () => {
    const markdown = '7.  [ ]   a  ^ci-a \t\n      *   note  \n7. [ ] b ^ci-b\n\n^ck-one'
    const lines = [bullet('note')]

    expect(applyMirror(markdown, 'ci-a', { state: 'x', text: 'a', lines })).toBe(
      markdown.replace('[ ]   a', '[x]   a'),
    )
    expect(applyMirror(markdown, 'ci-a', { state: ' ', text: 'new', lines })).toBe(
      markdown.replace('a  ^ci-a', 'new ^ci-a'),
    )
  })

  it('adds and removes a text', () => {
    const content = { state: ' ', lines: [] }

    expect(applyMirror('- [ ] ^ci-a', 'ci-a', { ...content, text: 'a' })).toBe('- [ ] a ^ci-a')
    expect(applyMirror('- [ ] a ^ci-a', 'ci-a', { ...content, text: '' })).toBe('- [ ] ^ci-a')
  })

  it('adds and removes the lines of an item, and keeps the item', () => {
    const old = '- [ ] a ^ci-a\n- [ ] b ^ci-b\n\n^ck-one'
    const content = { state: ' ', text: 'a', lines: [bullet('note')] }
    const written = applyMirror(old, 'ci-a', content)

    expect(written).toBe('- [ ] a ^ci-a\n\t- note\n- [ ] b ^ci-b\n\n^ck-one')
    expect(applyMirror(written, 'ci-a', { ...content, lines: [] })).toBe(old)
  })

  it('continues the numbers above a new line', () => {
    expect(
      applyMirror('1. [ ] a ^ci-a\n   1. [ ] b ^ci-b\n\n^ck-one', 'ci-b', {
        state: ' ',
        text: 'b',
        lines: [bullet('note', 0)],
      }),
    ).toBe('1. [ ] a ^ci-a\n   1. [ ] b ^ci-b\n   2. note\n\n^ck-one')
  })

  it('writes a # line to a list with a small indent once', () => {
    const lines = [bullet('b1'), continuation('# note')]
    const content = checklist(item('a', { lines }), item('b', { depth: 1 }))
    const written = rewrite('- [ ] a ^ci-a\n  - [ ] b ^ci-b', content)

    expect(written).toBe('- [ ] a ^ci-a\n  - b1\n    # note\n  - [ ] b ^ci-b')
    expect(rewrite(written, content)).toBe(written)
  })
})

describe('applyDecision for a list with mirrors and tasks without an ID', () => {
  it('keeps tasks without an ID below the item they were under, in their order', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] mine ^todo\n  - note\n- [ ] b ^ci-b\n- [ ] ',
        checklist(item('new'), item('b'), item('a')),
      ),
    ).toBe('- [ ] new ^ci-new\n- [ ] b ^ci-b\n- [ ] a ^ci-a\n- [ ] mine ^todo\n  - note\n- [ ] ')
  })

  it('moves a mirror down if a line under it would change the depth of the next item', () => {
    const list = '- [ ] a ^ci-a\n  - [ ] b ^ci-b\n    - [ ] m ^ci-m\n- note\n- [ ] c ^ci-c'
    const options = { itemOwner }
    const target = {
      items: new Map(['a', 'b', 'c', 'd'].map((name) => [`ci-${name}`, item(name)])),
      checklists: new Map([
        [
          'ck-one',
          checklistOf(
            checklist(item('a'), item('b', { depth: 1 }), item('d', { depth: 2 }), item('c')),
          ),
        ],
      ]),
    }

    expect(applyDecision(`${list}\n\n^ck-one`, target, options)).toBe(
      '- [ ] a ^ci-a\n  - [ ] b ^ci-b\n    - [ ] d ^ci-d\n    - [ ] m ^ci-m\n- note\n- [ ] c ^ci-c\n\n^ck-one',
    )
  })

  it('writes every line again if kept indents do not fit together', () => {
    const list =
      '- [ ] a ^ci-a\n    - [ ] c ^ci-c\n- [ ] x ^ci-x\n  - [ ] m ^ci-m\n    - [ ] d ^ci-d'
    const nested = { depth: 1 }
    const content = checklist(item('a'), item('c', nested), item('d', nested))
    const written = applyChecklist(`${list}\n\n^ck-one`, 'ck-one', content, { itemOwner })

    expect(checklistOf(parseNote(written, { itemOwner }).checklists[0] ?? content)).toEqual(
      checklistOf(content),
    )
    expect(written).toContain('  - [ ] m ^ci-m')
  })

  it('leaves a mirror behind when an item that has one in the copy is removed', () => {
    expect(
      applyDecision(
        '- [ ] a ^ci-a\n- [ ] b ^ci-b\n* [ ] b ^ci-b\n\n^ck-one',
        {
          items: new Map([['ci-b', item('b')]]),
          checklists: new Map([['ck-one', { preamble: [], items: [{ id: 'ci-a', depth: 0 }] }]]),
        },
        { itemOwner: () => 'ck-one' },
      ),
    ).toBe('- [ ] a ^ci-a\n* [ ] b ^ci-b\n\n^ck-one')
  })
})
