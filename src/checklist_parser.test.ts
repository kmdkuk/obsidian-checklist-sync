import { describe, expect, it } from 'vitest'
import { parseNote } from './checklist_parser.js'

const TRIP = `- Bring these on every trip
- [ ] Passport ^ci-p3x7ka
  - expires 2030, check before booking
  - [ ] Visa ^ci-v4b2mq
- [x] Charger ^ci-x9a0de
- [-] Umbrella ^ci-q2m8zt

^ck-k7f2m9qa
`

/** Texts of the items of each checklist. */
function itemTexts(markdown: string): string[][] {
  return parseNote(markdown).checklists.map(({ items }) => items.map(({ text }) => text))
}

function diagnosticCodes(markdown: string): string[] {
  return parseNote(markdown).diagnostics.map(({ code, line }) => `${line}: ${code}`)
}

describe('parseNote checklists', () => {
  it('parses the example of the ADR', () => {
    expect(parseNote(TRIP)).toEqual({
      checklists: [
        {
          id: 'ck-k7f2m9qa',
          preamble: [{ kind: 'bullet', depth: 0, text: 'Bring these on every trip' }],
          items: [
            {
              id: 'ci-p3x7ka',
              depth: 0,
              state: ' ',
              text: 'Passport',
              lines: [{ kind: 'bullet', depth: 1, text: 'expires 2030, check before booking' }],
              range: { start: 1, end: 3 },
            },
            {
              id: 'ci-v4b2mq',
              depth: 1,
              state: ' ',
              text: 'Visa',
              lines: [],
              range: { start: 3, end: 4 },
            },
            {
              id: 'ci-x9a0de',
              depth: 0,
              state: 'x',
              text: 'Charger',
              lines: [],
              range: { start: 4, end: 5 },
            },
            {
              id: 'ci-q2m8zt',
              depth: 0,
              state: '-',
              text: 'Umbrella',
              lines: [],
              range: { start: 5, end: 6 },
            },
          ],
          listRange: { start: 0, end: 6 },
          idLine: 7,
        },
      ],
      mirrors: [],
      diagnostics: [],
    })
  })

  it('keeps checklists with the same text and different IDs apart', () => {
    const { checklists } = parseNote('- [ ] a\n\n^ck-one\n\n- [ ] a\n\n^ck-two')
    expect(checklists.map(({ id, idLine }) => [id, idLine])).toEqual([
      ['ck-one', 2],
      ['ck-two', 6],
    ])
  })

  it('returns every copy of the same checklist', () => {
    const { checklists, diagnostics } = parseNote(`${TRIP}\n${TRIP}`)
    expect(checklists.map(({ id }) => id)).toEqual(['ck-k7f2m9qa', 'ck-k7f2m9qa'])
    expect(diagnostics).toEqual([])
  })

  it('keeps block IDs of the user in the text', () => {
    const [copy] = parseNote('- [ ] a ^todo\n- [ ] b ^ck2-x\n\n^ck-one').checklists
    expect(copy?.items.map(({ id, text }) => [id, text])).toEqual([
      [undefined, 'a ^todo'],
      [undefined, 'b ^ck2-x'],
    ])
  })

  it('reads an item that has only an ID', () => {
    const [copy] = parseNote('- [ ] ^ci-a\n\n^ck-one').checklists
    expect(copy?.items).toMatchObject([{ id: 'ci-a', text: '' }])
  })

  it('gives a line after a nested task to that task', () => {
    const [copy] = parseNote('- [ ] A\n  - [ ] B\n- note\n\n^ck-one').checklists
    expect(copy?.items).toMatchObject([
      { text: 'A', lines: [] },
      { text: 'B', lines: [{ kind: 'bullet', depth: -1, text: 'note' }] },
    ])
  })

  it('reads continuation lines as text', () => {
    const [copy] = parseNote('- [ ] A\n  more  \n\n^ck-one').checklists
    expect(copy?.items).toMatchObject([{ lines: [{ kind: 'text', depth: 1, text: 'more' }] }])
  })

  it('trims only spaces and tabs from texts', () => {
    const [copy] = parseNote('- [ ] A\u3000 \t\n  \u3000 \n\n^ck-one').checklists
    expect(copy?.items).toMatchObject([{ text: 'A\u3000', lines: [{ text: '\u3000' }] }])
  })

  it('keeps items with U+2028 in the checklist', () => {
    expect(itemTexts('- [ ] a\n- [ ] b\u2028c\n\n^ck-one')).toEqual([['a', 'b\u2028c']])
  })

  it.each(['# Heading', '', 'Paragraph', '```\n```', '---\na: 1\n---'])(
    'starts the list after %j',
    (above) => {
      expect(itemTexts(`${above}\n- [ ] a\n- [ ] b\n\n^ck-one`)).toEqual([['a', 'b']])
    },
  )

  it('leaves out indented lines that are not under a list item', () => {
    const [copy] = parseNote('Paragraph\n  more\n- [ ] a\n\n^ck-one').checklists
    expect(copy).toMatchObject({ preamble: [], listRange: { start: 2, end: 3 } })
  })

  it('keeps only the part of a loose list after the last blank line', () => {
    expect(itemTexts('- [ ] a\n\n- [ ] b\n- [ ] c\n\n^ck-one')).toEqual([['b', 'c']])
  })

  it.each(['*', '+', '1.', '1)'])('accepts the marker %s with tabs', (marker) => {
    const [copy] = parseNote(`${marker} [ ] a\n\t${marker} [ ] b\n\n^ck-one`).checklists
    expect(copy?.items.map(({ text, depth }) => [text, depth])).toEqual([
      ['a', 0],
      ['b', 1],
    ])
  })

  it('keeps states exactly as written', () => {
    const [copy] = parseNote('- [ ] a\n- [x] a\n- [X] a\n- [🔥] a\n\n^ck-one').checklists
    expect(copy?.items.map(({ state }) => state)).toEqual([' ', 'x', 'X', '🔥'])
  })

  it('parses a checklist after a fence opened on a list item line', () => {
    expect(itemTexts('- ```js\n  - [ ] code\n  ```\n\n- [ ] a\n\n^ck-one')).toEqual([['a']])
  })

  it('ignores fenced code blocks and frontmatter', () => {
    const nothing = { checklists: [], mirrors: [], diagnostics: [] }
    expect(parseNote(`\`\`\`\n${TRIP}^ck-\n\`\`\``)).toEqual(nothing)
    expect(parseNote('---\n- [ ] a ^ci-abc\n---')).toEqual(nothing)
  })
})

describe('parseNote mirrors', () => {
  it('reads a repeated item ID in one copy as a mirror', () => {
    const { checklists, mirrors, diagnostics } = parseNote(
      '- [ ] a ^ci-a\n- [x] b ^ci-a\n  note\n\n^ck-one',
    )
    expect(checklists[0]?.items.map(({ text }) => text)).toEqual(['a'])
    expect(mirrors).toEqual([
      {
        id: 'ci-a',
        checklistId: 'ck-one',
        state: 'x',
        text: 'b',
        lines: [{ kind: 'text', depth: 1, text: 'note' }],
        range: { start: 1, end: 3 },
      },
    ])
    expect(diagnostics).toEqual([])
  })

  it('reads the same item ID in two copies as list items', () => {
    const { checklists, mirrors } = parseNote(`${TRIP}\n${TRIP}`)
    expect(checklists.map(({ items }) => items.length)).toEqual([4, 4])
    expect(mirrors).toEqual([])
  })

  it('reads the daily note example of the ADR', () => {
    const daily = `## Today

- [ ] Book the hotel
- [ ] Passport ^ci-p3x7ka
  - renew at the city office
`
    expect(parseNote(daily)).toEqual({
      checklists: [],
      mirrors: [
        {
          id: 'ci-p3x7ka',
          state: ' ',
          text: 'Passport',
          lines: [{ kind: 'bullet', depth: 1, text: 'renew at the city office' }],
          range: { start: 3, end: 5 },
        },
      ],
      diagnostics: [],
    })
  })

  it.each(['  - [ ] task', '- note', '', '# Heading', 'Paragraph', '```\n```'])(
    'ends the lines of a mirror outside a checklist at %j',
    (next) => {
      const { mirrors } = parseNote(`- [ ] a ^ci-a\n  - b\n    c\n${next}\n  - d`)
      expect(mirrors[0]?.lines.map(({ depth, text }) => [depth, text])).toEqual([
        [1, 'b'],
        [2, 'c'],
      ])
    },
  )

  it('reads an item that another checklist owns as a mirror', () => {
    const markdown = '- [ ] a ^ci-a\n- [ ] b ^ci-b\n- [ ] c ^ci-c\n\n^ck-one'
    const owners = new Map([
      ['ci-a', 'ck-one'],
      ['ci-b', 'ck-two'],
    ])
    const { checklists, mirrors } = parseNote(markdown, { itemOwner: (id) => owners.get(id) })
    expect(checklists[0]?.items.map(({ id }) => id)).toEqual(['ci-a', 'ci-c'])
    expect(mirrors).toMatchObject([{ id: 'ci-b', checklistId: 'ck-one' }])
  })

  it('returns mirrors in document order', () => {
    const { mirrors } = parseNote(
      '- [ ] a ^ci-a\n\n- [ ] b ^ci-b\n- [ ] b ^ci-b\n\n^ck-one\n\n- [ ] c ^ci-c',
    )
    expect(mirrors.map(({ range }) => range.start)).toEqual([0, 3, 7])
  })
})

describe('parseNote diagnostics', () => {
  it.each([
    ['no blank line', '- [ ] a\n^ck-one', 1],
    ['two blank lines', '- [ ] a\n\n\n^ck-one', 3],
    ['a heading', '# a\n\n^ck-one', 2],
    ['an indented line without a list', 'a\n  b\n\n^ck-one', 3],
    ['nothing', '^ck-one', 0],
  ])('reports a checklist ID after %s', (_, markdown, line) => {
    const { checklists, diagnostics } = parseNote(markdown)
    expect(checklists).toEqual([])
    expect(diagnostics).toEqual([
      {
        code: 'checklist-id-without-list',
        line,
        message:
          'The checklist ID must be on its own line, after a list and exactly one blank line',
      },
    ])
  })

  it.each(['^ck-', '^ck-a_b'])('reports the invalid checklist ID %s', (id) => {
    expect(parseNote(`- [ ] a\n\n${id}`)).toMatchObject({
      checklists: [],
      diagnostics: [{ code: 'invalid-checklist-id', line: 2 }],
    })
  })

  it.each([
    ['no blank line', '^ck-one', 'checklist-id-without-list', 2],
    ['two blank lines', '\n\n^ck-one', 'checklist-id-without-list', 4],
    ['an invalid ID', '\n^ck-a_b', 'invalid-checklist-id', 3],
    ['an invalid ID and no blank line', '^ck-a_b', 'invalid-checklist-id', 2],
  ])('does not return items as mirrors above a checklist ID with %s', (_, end, code, line) => {
    const { checklists, mirrors, diagnostics } = parseNote(
      `- [ ] a ^ci-a\n- [ ] b ^ci-b\n${end}\n\n- [ ] c ^ci-c`,
    )
    expect(checklists).toEqual([])
    expect(mirrors.map(({ id }) => id)).toEqual(['ci-c'])
    expect(diagnostics).toMatchObject([{ code, line }])
    expect(diagnostics[0]).not.toHaveProperty('checklistId')
  })

  it('keeps mirrors that a paragraph separates from a broken checklist ID', () => {
    const { mirrors } = parseNote('- [ ] a ^ci-a\n\nParagraph\n\n^ck-one')
    expect(mirrors.map(({ id }) => id)).toEqual(['ci-a'])
  })

  it('keeps the other mirrors of a list with a checklist ID at the end of an item', () => {
    const { mirrors } = parseNote('- [ ] a ^ci-a\n- [ ] b ^ck-one')
    expect(mirrors.map(({ id }) => id)).toEqual(['ci-a'])
  })

  it('leaves out only the broken one of two copies of a checklist', () => {
    const markdown = '- [ ] a ^ci-a\n- [ ] b ^ci-b_\n\n^ck-one\n\n- [ ] a ^ci-a\n\n^ck-one'
    const { checklists, diagnostics } = parseNote(markdown)
    expect(checklists).toMatchObject([{ id: 'ck-one', idLine: 7 }])
    expect(diagnostics).toMatchObject([{ code: 'invalid-item-id', line: 1, checklistId: 'ck-one' }])
  })

  it('disables the copy that holds an invalid item ID', () => {
    const markdown =
      '- [ ] a ^ci-a\n- [ ] a ^ci-a\n- [ ] b ^ci-a_b\n\n^ck-one\n\n- [ ] c\n\n^ck-two'
    const { checklists, mirrors, diagnostics } = parseNote(markdown)
    expect(checklists.map(({ id }) => id)).toEqual(['ck-two'])
    expect(mirrors).toEqual([])
    expect(diagnostics).toMatchObject([{ code: 'invalid-item-id', line: 2, checklistId: 'ck-one' }])
  })

  it('does not return a mirror with an invalid item ID', () => {
    expect(parseNote('- [ ] a ^ci-a_b')).toMatchObject({
      mirrors: [],
      diagnostics: [{ code: 'invalid-item-id', line: 0 }],
    })
  })

  it('disables the mirror that has a broken marker in its lines', () => {
    const { mirrors, diagnostics } = parseNote('- [ ] a ^ci-a\n  - b ^ci-b\n- [ ] c ^ci-c')
    expect(mirrors.map(({ id }) => id)).toEqual(['ci-c'])
    expect(diagnostics).toMatchObject([
      { code: 'item-id-on-non-task-line', line: 1, itemId: 'ci-a' },
    ])
  })

  it.each(['- note ^ci-abc', 'Paragraph ^ci-abc', '# Heading ^ci-abc', '^ci-abc', '  ^ci-abc'])(
    'reports an item ID on the line %j',
    (markdown) => {
      expect(diagnosticCodes(markdown)).toEqual(['0: item-id-on-non-task-line'])
    },
  )

  it('reports an invalid item ID on a line without a checkbox', () => {
    expect(diagnosticCodes('- note ^ci-a_b')).toEqual(['0: invalid-item-id'])
  })

  it.each(['- [ ] foo ^ck-abc', '- [ ] foo ^ck-abc '])(
    'reports a checklist ID at the end of the line %j',
    (markdown) => {
      expect(diagnosticCodes(markdown)).toEqual(['0: checklist-id-without-list'])
    },
  )

  it('returns diagnostics in document order', () => {
    expect(diagnosticCodes('^ck-one\n- a ^ci-a\n- [ ] b ^ci-\n^ck-')).toEqual([
      '0: checklist-id-without-list',
      '1: item-id-on-non-task-line',
      '2: invalid-item-id',
      '3: invalid-checklist-id',
    ])
  })
})

function itemOwner(id: string): string {
  return id === 'ci-other' ? 'ck-two' : 'ck-one'
}

describe('parseNote list diagnostics', () => {
  it('reports a checklist whose list has no tasks', () => {
    expect(parseNote('- intro\n\n^ck-one')).toMatchObject({
      checklists: [],
      diagnostics: [{ code: 'checklist-without-items', line: 2, checklistId: 'ck-one' }],
    })
  })

  it.each(['- [ ] ', '- [ ] foo ^todo', '- [ ] M ^ci-other'])(
    'reports a checklist with only %j once items need an ID',
    (line) => {
      const markdown = `- intro\n${line}\n\n^ck-one`

      expect(parseNote(markdown, { itemOwner, requiresItemIds: true })).toMatchObject({
        checklists: [],
        mirrors: [],
        diagnostics: [{ code: 'checklist-without-items', line: 3 }],
      })
    },
  )

  it.each(['', 'Some text', '\nSome text\n  more\n'])(
    'reports a checklist that is split by %j, and leaves out both parts',
    (between) => {
      const markdown = `- [ ] a ^ci-a\n${between}\n- [ ] b ^ci-b\n\n^ck-one`

      expect(parseNote(markdown, { itemOwner })).toMatchObject({
        checklists: [],
        mirrors: [],
        diagnostics: [{ code: 'checklist-split', checklistId: 'ck-one' }],
      })
    },
  )

  it.each([
    ['has an item of the checklist', '- [ ] c ^ci-c', []],
    ['has only a new item', '- [ ] new', []],
    ['has an item of another checklist', '- [ ] other ^ci-other', ['ci-other']],
  ])('leaves out every part of a checklist if the middle one %s', (_, middle, mirrors) => {
    const markdown = `- [ ] a ^ci-a\n\n${middle}\n\ntext\n\n- [ ] b ^ci-b\n\n^ck-one`
    const parsed = parseNote(markdown, { itemOwner })

    expect(parsed.checklists).toEqual([])
    expect(parsed.mirrors.map(({ id }) => id)).toEqual(mirrors)
    expect(parsed.diagnostics.map(({ code }) => code)).toEqual(['checklist-split'])
  })

  it('leaves out the parts of a checklist only up to a heading', () => {
    const markdown =
      '- [ ] a ^ci-a\n\n# More\n\n- [ ] c ^ci-c\n\n- [ ] d ^ci-d\n\n- [ ] b ^ci-b\n\n^ck-one'

    expect(parseNote(markdown, { itemOwner })).toMatchObject({
      checklists: [],
      mirrors: [{ id: 'ci-a' }],
    })
  })

  it.each([
    ['a heading', '- [ ] a ^ci-a\n\n# More\n- [ ] b ^ci-b\n\n^ck-one'],
    ['a code block', '- [ ] a ^ci-a\n```\n```\n- [ ] b ^ci-b\n\n^ck-one'],
    ['the ID of another copy', '- [ ] a ^ci-a\n\n^ck-one\n\n- [ ] b ^ci-b\n\n^ck-one'],
    ['a broken checklist ID', '- [ ] a ^ci-a\n\n^ck-a_b\n\n- [ ] b ^ci-b\n\n^ck-one'],
  ])('does not report a list above %s as split off', (_, markdown) => {
    const { diagnostics } = parseNote(markdown, { itemOwner })

    expect(diagnostics.map(({ code }) => code)).not.toContain('checklist-split')
  })

  it.each(['- [ ] b ^ci-b', '- [ ] other ^ci-other', '- [ ] no ID', '- note'])(
    'does not report the list %j above as split off',
    (above) => {
      const markdown = `${above}\n\n- [ ] b ^ci-b\n\n^ck-one`

      expect(parseNote(markdown, { itemOwner }).diagnostics).toEqual([])
    },
  )

  it('reports only the copies with an item that two checklists claim', () => {
    const markdown = '- [ ] a ^ci-a\n\n^ck-one\n\n- [ ] b ^ci-b\n\n^ck-one'

    expect(parseNote(markdown, { contestedIds: new Set(['ci-a']) })).toMatchObject({
      checklists: [{ idLine: 6 }],
      diagnostics: [{ code: 'item-in-two-checklists', line: 2, checklistId: 'ck-one' }],
    })
  })
})
