import { describe, expect, it } from 'vitest'
import {
  type BodyLine,
  type ChecklistContent,
  type ChecklistItemContent,
  type ItemContent,
  parseNote,
} from './checklist_parser.js'
import { applyChecklist, applyMirror } from './checklist_writer.js'

const TRIP = `- Bring these on every trip
- [ ] Passport ^ci-p3x7ka
  - expires 2030, check before booking
  - [ ] Visa ^ci-v4b2mq
- [x] Charger ^ci-x9a0de
- [-] Umbrella ^ci-q2m8zt

^ck-k7f2m9qa
`

function item(
  name: string,
  { depth = 0, state = ' ', lines = [] }: Partial<ChecklistItemContent> = {},
): ChecklistItemContent {
  return { id: `ci-${name}`, text: name, depth, state, lines }
}

function bullet(text: string, depth = 1): BodyLine {
  return { kind: 'bullet', depth, text }
}

function continuation(text: string, depth = 1): BodyLine {
  return { kind: 'text', depth, text }
}

/** Says that another checklist owns `ci-m`. */
function itemOwner(id: string): string | undefined {
  return id === 'ci-m' ? 'ck-two' : undefined
}

function checklist(...items: ChecklistItemContent[]): ChecklistContent {
  return { preamble: [], items }
}

/** Content of the first checklist in the note, without IDs of the place it is in. */
function firstContent(markdown: string): ChecklistContent {
  const [copy] = parseNote(markdown).checklists
  if (!copy) {
    throw new Error('The note has no checklist')
  }
  return {
    preamble: copy.preamble,
    items: copy.items.map(({ id, depth, state, text, lines }) => ({
      ...(id === undefined ? {} : { id }),
      depth,
      state,
      text,
      lines,
    })),
  }
}

/** Apply content to a note that is only one checklist, and return the list lines. */
function rewrite(list: string, content: ChecklistContent): string {
  const result = applyChecklist(`${list}\n\n^ck-one`, 'ck-one', content)
  expect(result.endsWith('\n\n^ck-one')).toBe(true)
  return result.slice(0, -'\n\n^ck-one'.length)
}

describe('applyChecklist round trip', () => {
  it.each([
    TRIP,
    TRIP.replaceAll('\n', '\r\n'),
    '-   [ ] a\n-  b  \n\n^ck-one',
    '1. [ ] a\n1. [ ] b ^ci-b  \n1. [ ] c\n\n^ck-one\n',
    '* [ ] a\n    + [ ] b\n  1) c\n\ttext\n\n ^ck-one ',
    '- [ ] a ^ci-a\n- [x] a ^ci-a\n- [ ] b\n\n^ck-one',
  ])('does not change %j', (markdown) => {
    const { checklists } = parseNote(markdown)
    expect(checklists).toHaveLength(1)
    for (const copy of checklists) {
      expect(applyChecklist(markdown, copy.id, copy)).toBe(markdown)
    }
  })

  it('writes lines at the depth of the parent task and above so that they read the same', () => {
    const content = firstContent('- [ ] A\n  - [ ] B\n  text\n- note\n- [ ] C\n\n^ck-one')
    expect(content.items[1]?.lines).toEqual([continuation('text', 0), bullet('note', -1)])
    const written = applyChecklist('* [ ] old\n\n^ck-one', 'ck-one', content)
    expect(written).toBe('* [ ] A\n\t* [ ] B\n\ttext\n* note\n* [ ] C\n\n^ck-one')
    expect(firstContent(written)).toEqual(content)
  })
})

describe('applyChecklist scope', () => {
  it('does not touch anything outside the list', () => {
    const before = '---\nk: v\n---\n# Trip  \r\ntext\n\n'
    const after = '\n \n ^ck-one \r\n\n- [ ] a ^ci-a\n- [ ] b\n\n^ck-two\n\n```\n- [ ] a ^ci-a'
    expect(
      applyChecklist(
        `${before}- [ ] a ^ci-a${after}`,
        'ck-one',
        checklist(item('a', { state: 'x' })),
      ),
    ).toBe(`${before}- [x] a ^ci-a${after}`)
  })

  it('uses CRLF for new lines in a CRLF note', () => {
    expect(
      applyChecklist('- [ ] a ^ci-a\r\n\r\n^ck-one', 'ck-one', checklist(item('a'), item('b'))),
    ).toBe('- [ ] a ^ci-a\r\n- [ ] b ^ci-b\r\n\r\n^ck-one')
  })

  it('changes only the checklist with the ID', () => {
    const list = '- [ ] a ^ci-a\n\n'
    expect(
      applyChecklist(
        `${list}^ck-one\n\n${list}^ck-two`,
        'ck-two',
        checklist(item('a', { state: 'x' })),
      ),
    ).toBe(`${list}^ck-one\n\n- [x] a ^ci-a\n\n^ck-two`)
  })

  it('updates every copy and keeps the format of each', () => {
    const markdown = `- [ ] a ^ci-a
  - [ ] b ^ci-b

^ck-one

1. [ ] a ^ci-a
\t1. [ ] b ^ci-b

^ck-one`
    const content = checklist(item('a'), item('b', { depth: 1 }), item('c', { depth: 1 }))
    expect(applyChecklist(markdown, 'ck-one', content)).toBe(`- [ ] a ^ci-a
  - [ ] b ^ci-b
  - [ ] c ^ci-c

^ck-one

1. [ ] a ^ci-a
\t1. [ ] b ^ci-b
\t2. [ ] c ^ci-c

^ck-one`)
  })

  it('does not write a copy that has a diagnostic', () => {
    const markdown = '- [ ] a ^ci-a\n- [ ] b ^ci-b_\n\n^ck-one'
    expect(applyChecklist(markdown, 'ck-one', checklist(item('c')))).toBe(markdown)
  })

  it('writes the healthy copy when another copy of the checklist has a diagnostic', () => {
    const broken = '- [ ] a ^ci-a\n- [ ] b ^ci-b_\n\n^ck-one\n\n'
    expect(
      applyChecklist(`${broken}- [ ] a ^ci-a\n\n^ck-one`, 'ck-one', checklist(item('c'))),
    ).toBe(`${broken}- [ ] c ^ci-c\n\n^ck-one`)
  })

  it('throws when a copy would have no lines left', () => {
    expect(() => rewrite('- [ ] a ^ci-a', checklist())).toThrow('would have no lines left')
  })
})

describe('applyChecklist content', () => {
  it('adds, removes, reorders and nests items', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] b ^ci-b\n- [ ] c ^ci-c',
        checklist(item('c'), item('new', { depth: 1 }), item('a', { depth: 2 })),
      ),
    ).toBe('- [ ] c ^ci-c\n\t- [ ] new ^ci-new\n\t\t- [ ] a ^ci-a')
  })

  it('changes the preamble', () => {
    expect(
      rewrite('- old\n- [ ] a ^ci-a', {
        preamble: [bullet('new', 0), continuation('more')],
        items: [item('a')],
      }),
    ).toBe('- new\n\tmore\n- [ ] a ^ci-a')
  })

  it('writes a preamble without items', () => {
    expect(rewrite('- old\n- [ ] a ^ci-a', { preamble: [bullet('new', 0)], items: [] })).toBe(
      '- new',
    )
  })

  it('writes the state exactly', () => {
    expect(rewrite('- [x] a ^ci-a', checklist(item('a', { state: 'X' })))).toBe('- [X] a ^ci-a')
  })

  it('writes items without text or ID', () => {
    const empty = { depth: 0, state: ' ', text: '', lines: [bullet('')] }
    expect(rewrite('- [ ] a', checklist(empty, { ...empty, id: 'ci-b', lines: [] }))).toBe(
      '- [ ]\n\t-\n- [ ] ^ci-b',
    )
  })
})

describe('applyChecklist format', () => {
  it('numbers an ordered list from its first number', () => {
    expect(
      rewrite('3. [ ] a ^ci-a\n3. [ ] b ^ci-b', checklist(item('a'), item('b'), item('c'))),
    ).toBe('3. [ ] a ^ci-a\n4. [ ] b ^ci-b\n5. [ ] c ^ci-c')
  })

  it('numbers nested items from 1 below each parent', () => {
    const nested = (name: string): ChecklistItemContent => item(name, { depth: 1 })
    expect(
      rewrite(
        '2) [ ] a ^ci-a',
        checklist(item('a'), nested('b'), nested('c'), item('d'), nested('e')),
      ),
    ).toBe('2) [ ] a ^ci-a\n\t1) [ ] b ^ci-b\n\t2) [ ] c ^ci-c\n3) [ ] d ^ci-d\n\t1) [ ] e ^ci-e')
  })

  it('takes the indent of a flat list from the other lists of the note', () => {
    const other = '- x\n   - y\n\n'
    expect(
      applyChecklist(
        `${other}- [ ] a ^ci-a\n\n^ck-one`,
        'ck-one',
        checklist(item('a'), item('b', { depth: 1 })),
      ),
    ).toBe(`${other}- [ ] a ^ci-a\n   - [ ] b ^ci-b\n\n^ck-one`)
  })

  it('keeps the nesting when the first indents of two depths are the same', () => {
    const list =
      '- [ ] a ^ci-a\n    - [ ] b ^ci-b\n- [ ] c ^ci-c\n  - [ ] d ^ci-d\n    - [ ] e ^ci-e'
    const content = firstContent(`${list.replace('[ ] a', '[x] a')}\n\n^ck-one`)
    const written = rewrite(list, content)
    expect(written).toBe(
      '- [x] a ^ci-a\n    - [ ] b ^ci-b\n- [ ] c ^ci-c\n    - [ ] d ^ci-d\n        - [ ] e ^ci-e',
    )
    expect(firstContent(`${written}\n\n^ck-one`)).toEqual(content)
  })

  it('keeps a line that holds only a wide space', () => {
    const content = checklist(item('a', { lines: [continuation('\u3000')] }), item('b'))
    const written = rewrite('- [ ] b ^ci-b', content)
    expect(firstContent(`${written}\n\n^ck-one`)).toEqual(content)
  })

  it('indents a text line that starts with # so that it is not a heading', () => {
    const content = checklist(item('a', { lines: [continuation('# b')] }), item('c', { depth: 1 }))
    const written = rewrite('- [ ] a ^ci-a\n  - [ ] c ^ci-c', content)
    expect(written).toBe('- [ ] a ^ci-a\n    # b\n  - [ ] c ^ci-c')
    expect(firstContent(`${written}\n\n^ck-one`)).toEqual(content)
  })
})

describe('applyChecklist with mirrors in the copy', () => {
  it('keeps the line offset of a mirror', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] b ^ci-b\n*  [x] mirror ^ci-a  \n   note\n- [ ] c ^ci-c',
        checklist(item('a'), item('new'), item('b'), item('c')),
      ),
    ).toBe(
      '- [ ] a ^ci-a\n- [ ] new ^ci-new\n*  [x] mirror ^ci-a  \n   note\n- [ ] b ^ci-b\n- [ ] c ^ci-c',
    )
  })

  it('does not put a mirror between an item and its lines', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] m ^ci-a\n- [ ] b ^ci-b',
        checklist(item('a', { lines: [bullet('1'), bullet('2')] }), item('b')),
      ),
    ).toBe('- [ ] a ^ci-a\n\t- 1\n\t- 2\n- [ ] m ^ci-a\n- [ ] b ^ci-b')
  })

  it('puts mirrors past the new end at the end, in their order', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] b ^ci-b\n- [ ] c ^ci-c\n- [ ] m1 ^ci-a\n- [ ] m2 ^ci-a',
        checklist(item('a')),
      ),
    ).toBe('- [ ] a ^ci-a\n- [ ] m1 ^ci-a\n- [ ] m2 ^ci-a')
  })

  it('keeps an item that another checklist owns', () => {
    expect(
      applyChecklist(
        '- [ ] a ^ci-a\n- [ ] m ^ci-m\n- [ ] b ^ci-b\n\n^ck-one',
        'ck-one',
        checklist(item('a'), item('c')),
        { itemOwner },
      ),
    ).toBe('- [ ] a ^ci-a\n- [ ] m ^ci-m\n- [ ] c ^ci-c\n\n^ck-one')
  })

  it('does not put a mirror above a new preamble', () => {
    expect(
      applyChecklist(
        '- [ ] m ^ci-m\n- [ ] a ^ci-a\n\n^ck-one',
        'ck-one',
        { preamble: [bullet('intro', 0)], items: [item('a')] },
        { itemOwner },
      ),
    ).toBe('- intro\n- [ ] m ^ci-m\n- [ ] a ^ci-a\n\n^ck-one')
  })
})

describe('applyMirror', () => {
  const content: ItemContent = {
    state: 'x',
    text: 'new',
    lines: [bullet('one'), continuation('two', 2)],
  }

  it('updates a mirror outside a checklist and keeps its indent and marker', () => {
    expect(
      applyMirror(
        'before\n  *  [ ] old ^ci-a\n     + note\n  * [ ] other ^ci-b\nafter',
        'ci-a',
        content,
      ),
    ).toBe('before\n  *  [x] new ^ci-a\n     + one\n        two\n  * [ ] other ^ci-b\nafter')
  })

  it('updates a mirror in a copy and not the list item with the same ID', () => {
    expect(
      applyMirror('- [ ] old ^ci-a\n- [ ] b ^ci-b\n1. [ ] old ^ci-a\n\n^ck-one', 'ci-a', content),
    ).toBe('- [ ] old ^ci-a\n- [ ] b ^ci-b\n1. [x] new ^ci-a\n\t- one\n\t\ttwo\n\n^ck-one')
  })

  it('updates every mirror of the item', () => {
    expect(
      applyMirror('- [ ] a ^ci-a\n  - x\n\n+ [ ] a ^ci-a\n', 'ci-a', { ...content, lines: [] }),
    ).toBe('- [x] new ^ci-a\n\n+ [x] new ^ci-a\n')
  })

  it('updates an item that another checklist owns', () => {
    const markdown = '- [ ] a ^ci-a\n- [ ] m ^ci-m\n\n^ck-one'
    const update = { state: 'x', text: 'm', lines: [] }
    expect(applyMirror(markdown, 'ci-m', update)).toBe(markdown)
    expect(
      applyMirror(markdown, 'ci-m', update, {
        itemOwner,
      }),
    ).toBe('- [ ] a ^ci-a\n- [x] m ^ci-m\n\n^ck-one')
  })

  it('does not change a mirror that has the same content', () => {
    const markdown = '-   [x]  new ^ci-a \n   7. one\n        two  '
    expect(applyMirror(markdown, 'ci-a', content)).toBe(markdown)
  })

  it('does not write a mirror that has a diagnostic', () => {
    const markdown = '- [ ] a ^ci-a\n  - b ^ci-b'
    expect(applyMirror(markdown, 'ci-a', content)).toBe(markdown)
  })

  it('nests lines that are not nested in the checklist', () => {
    expect(
      applyMirror('- [ ] a ^ci-a', 'ci-a', {
        ...content,
        lines: [continuation('same', 0), bullet('above', -1)],
      }),
    ).toBe('- [x] new ^ci-a\n\tsame\n\t- above')
  })

  it('writes lines above the depth of a mirror in a copy', () => {
    const written = applyMirror('- [ ] a ^ci-a\n  - [ ] a ^ci-a\n- [ ] b\n\n^ck-one', 'ci-a', {
      ...content,
      lines: [continuation('same', 0), bullet('above', -1), bullet('top', -3)],
    })
    expect(written).toBe(
      '- [ ] a ^ci-a\n  - [x] new ^ci-a\n  same\n- above\n- top\n- [ ] b\n\n^ck-one',
    )
  })

  it('indents new lines of a mirror in a copy like the copy, not like the rest of the note', () => {
    const other = '- x\n    - y\n\n'
    const copy = '- [ ] a ^ci-a\n  - [ ] b ^ci-b\n'
    expect(
      applyMirror(`${other}${copy}- [ ] a ^ci-a\n\n^ck-one`, 'ci-a', {
        ...content,
        lines: [bullet('one')],
      }),
    ).toBe(`${other}${copy}- [x] new ^ci-a\n  - one\n\n^ck-one`)
  })

  it('numbers ordered lines from 1 in each run', () => {
    expect(
      applyMirror('- [ ] a ^ci-a\n   4) x', 'ci-a', {
        ...content,
        lines: [bullet('1'), bullet('1.1', 2), bullet('1.2', 2), bullet('2'), bullet('2.1', 2)],
      }),
    ).toBe('- [x] new ^ci-a\n   1) 1\n      1) 1.1\n      2) 1.2\n   2) 2\n      1) 2.1')
  })

  it('indents a text line that starts with # so that it is not a heading', () => {
    expect(
      applyMirror('- [ ] a ^ci-a\n  - b', 'ci-a', { ...content, lines: [continuation('# c')] }),
    ).toBe('- [x] new ^ci-a\n    # c')
  })
})
