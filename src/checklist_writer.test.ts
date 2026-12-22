import { describe, expect, it } from 'vitest'
import {
  type ChecklistContent,
  type ChecklistItemContent,
  type ItemContent,
  parseNote,
} from './checklist_parser.js'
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

const TRIP = `- Bring these on every trip
- [ ] Passport ^ci-p3x7ka
  - expires 2030, check before booking
  - [ ] Visa ^ci-v4b2mq
- [x] Charger ^ci-x9a0de
- [-] Umbrella ^ci-q2m8zt

^ck-k7f2m9qa
`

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

describe('applyChecklist round trip', () => {
  it.each([
    TRIP,
    TRIP.replaceAll('\n', '\r\n'),
    '-   [ ] a\n-  b  \n\n^ck-one',
    '1. [ ] a\n1. [ ] b ^ci-b  \n1. [ ] c\n\n^ck-one\n',
    '* [ ] a\n    + [ ] b\n  1) c\n\ttext\n\n ^ck-one ',
    '- [ ] a ^ci-a\n- [ ] a ^ci-a\n- [ ] b\n\n^ck-one',
  ])('does not change %j', (markdown) => {
    const { checklists } = parseNote(markdown)
    expect(checklists).toHaveLength(1)
    for (const copy of checklists) {
      expect(applyChecklist(markdown, copy.id, copy)).toBe(markdown)
    }
  })

  it('writes lines at the depth of the parent task and above so that they read the same', () => {
    const content = firstContent(
      '- [ ] A ^ci-a\n  - [ ] B ^ci-b\n  text\n- note\n- [ ] C ^ci-c\n\n^ck-one',
    )
    expect(content.items[1]?.lines).toEqual([continuation('text', 0), bullet('note', -1)])
    const written = applyChecklist('* [ ] old ^ci-a\n\n^ck-one', 'ck-one', content)
    expect(written).toBe('* [ ] A ^ci-a\n\t* [ ] B ^ci-b\n\ttext\n* note\n* [ ] C ^ci-c\n\n^ck-one')
    expect(firstContent(written)).toEqual(content)
  })
})

describe('applyChecklist scope', () => {
  it('does not touch anything outside the list', () => {
    const before = '---\nk: v\n---\n# Trip  \r\ntext\n\n'
    const after = '\n \n ^ck-one \r\n\n- [ ] c ^ci-c\n- [ ] b\n\n^ck-two\n\n```\n- [ ] a ^ci-a'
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
      applyChecklist(`${list}^ck-one\n\n${list}^ck-two`, 'ck-two', checklist(item('a'), item('b'))),
    ).toBe(`${list}^ck-one\n\n- [ ] a ^ci-a\n- [ ] b ^ci-b\n\n^ck-two`)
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
    expect(() => rewrite('- [ ] a ^ci-a', checklist())).toThrow('Cannot write checklist ck-one')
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

  it('throws rather than leave a preamble without items', () => {
    expect(() =>
      rewrite('- old\n- [ ] a ^ci-a', { preamble: [bullet('new', 0)], items: [] }),
    ).toThrow('Cannot write checklist ck-one')
  })

  it('writes the state exactly', () => {
    expect(rewrite('- [x] a ^ci-a', checklist(item('a', { state: 'X' })))).toBe('- [X] a ^ci-a')
  })

  it('writes items without text', () => {
    const empty = { depth: 0, state: ' ', text: '', lines: [bullet('')] }
    expect(
      rewrite('- [ ] a ^ci-a', checklist({ ...empty, id: 'ci-a' }, { ...empty, id: 'ci-b' })),
    ).toBe('- [ ] ^ci-a\n\t-\n- [ ] ^ci-b\n\t-')
  })
})

function nested(name: string): ChecklistItemContent {
  return item(name, { depth: 1 })
}

describe('applyChecklist format', () => {
  it('numbers an ordered list from its first number', () => {
    expect(
      rewrite('3. [ ] a ^ci-a\n3. [ ] b ^ci-b', checklist(item('a'), item('b'), item('c'))),
    ).toBe('3. [ ] a ^ci-a\n4. [ ] b ^ci-b\n5. [ ] c ^ci-c')
  })

  it('numbers nested items from 1 below each parent', () => {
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
      '- [x] a ^ci-a\n    - [ ] b ^ci-b\n- [ ] c ^ci-c\n  - [ ] d ^ci-d\n    - [ ] e ^ci-e',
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
  it('keeps a mirror and its format below the item it was under', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] b ^ci-b\n*  [ ] a ^ci-a  \n- [ ] c ^ci-c',
        checklist(item('a'), item('new'), item('b'), item('c')),
      ),
    ).toBe('- [ ] a ^ci-a\n- [ ] new ^ci-new\n- [ ] b ^ci-b\n*  [ ] a ^ci-a  \n- [ ] c ^ci-c')
  })

  it('does not put a mirror between an item and its lines', () => {
    expect(
      rewrite(
        '- [ ] b ^ci-b\n- [ ] b ^ci-b\n- [ ] a ^ci-a',
        checklist(item('b', { lines: [bullet('1'), bullet('2')] }), item('c'), item('a')),
      ),
    ).toBe('- [ ] b ^ci-b\n\t- 1\n\t- 2\n- [ ] b ^ci-b\n\t- 1\n\t- 2\n- [ ] c ^ci-c\n- [ ] a ^ci-a')
  })

  it('keeps the order of mirrors whose items above are gone', () => {
    expect(
      rewrite(
        '- [ ] a ^ci-a\n- [ ] b ^ci-b\n- [ ] c ^ci-c\n* [ ] a ^ci-a\n+ [ ] a ^ci-a',
        checklist(item('a')),
      ),
    ).toBe('- [ ] a ^ci-a\n* [ ] a ^ci-a\n+ [ ] a ^ci-a')
  })

  it('never puts a mirror above the item itself', () => {
    expect(
      rewrite('- [ ] a ^ci-a\n* [ ] a ^ci-a\n- [ ] b ^ci-b', checklist(item('b'), item('a'))),
    ).toBe('- [ ] b ^ci-b\n- [ ] a ^ci-a\n* [ ] a ^ci-a')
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

  it('updates the list item and its mirror in the same copy', () => {
    expect(
      applyMirror('- [ ] old ^ci-a\n- [ ] b ^ci-b\n1. [ ] old ^ci-a\n\n^ck-one', 'ci-a', content),
    ).toBe(
      '- [x] new ^ci-a\n\t- one\n\t\ttwo\n- [ ] b ^ci-b\n1. [x] new ^ci-a\n\t- one\n\t\ttwo\n\n^ck-one',
    )
  })

  it('updates every mirror of the item', () => {
    expect(
      applyMirror('- [ ] a ^ci-a\n  - x\n\n+ [ ] a ^ci-a\n', 'ci-a', { ...content, lines: [] }),
    ).toBe('- [x] new ^ci-a\n\n+ [x] new ^ci-a\n')
  })

  it('updates an item that another checklist owns', () => {
    const markdown = '- [ ] a ^ci-a\n- [ ] m ^ci-m\n\n^ck-one'
    const update = { state: 'x', text: 'm', lines: [] }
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

  it('nests every line of a mirror in a copy, so that the items below keep their depth', () => {
    const copy = '- [ ] a ^ci-a\n  - [ ] m ^ci-m\n    - [ ] c ^ci-c\n\n^ck-one'
    const lines = [continuation('same', 0), bullet('above', -1), bullet('top', -3)]
    const written = applyMirror(copy, 'ci-m', { state: ' ', text: 'm', lines }, { itemOwner })
    expect(written).toBe(
      '- [ ] a ^ci-a\n  - [ ] m ^ci-m\n    same\n    - above\n    - top\n    - [ ] c ^ci-c\n\n^ck-one',
    )
  })

  it('indents new lines of a mirror in a copy like the copy, not like the rest of the note', () => {
    const other = '- x\n    - y\n\n'
    const copy = '- [ ] a ^ci-a\n  - [ ] b ^ci-b\n'
    expect(
      applyMirror(
        `${other}${copy}- [ ] m ^ci-m\n\n^ck-one`,
        'ci-m',
        { ...content, lines: [bullet('one')] },
        { itemOwner },
      ),
    ).toBe(`${other}${copy}- [x] new ^ci-m\n  - one\n\n^ck-one`)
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
