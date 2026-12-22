import { describe, expect, it } from 'vitest'
import { blockIdsIn, ChecklistIndex } from './checklist_index.js'
import { parseNote } from './checklist_parser.js'

const ID = 'ck-aaaaaaaa'

function list(items: string, id = ID): string {
  return `${items}\n\n^${id}\n`
}

const PASSPORT = list('- [ ] Passport ^ci-p3x7ka')

function set(index: ChecklistIndex, path: string, markdown: string, mtime = 1): void {
  index.setNote(path, mtime, parseNote(markdown), blockIdsIn(markdown))
}

function indexOf(notes: Readonly<Record<string, string>>): ChecklistIndex {
  const index = new ChecklistIndex()
  for (const [path, markdown] of Object.entries(notes)) {
    set(index, path, markdown)
  }
  return index
}

function firstText(index: ChecklistIndex): string | undefined {
  return index.getChecklist(ID)?.content.items[0]?.text
}

describe('ChecklistIndex', () => {
  it('answers queries on an empty index with nothing', () => {
    const index = new ChecklistIndex()
    expect(index.getChecklist(ID)).toBeUndefined()
    expect(index.listChecklists()).toEqual([])
    expect(index.locations(ID)).toEqual([])
    expect(index.occurrences('ci-p3x7ka')).toEqual([])
    expect(index.usedIds().size).toBe(0)
  })

  it('finds the notes with any of the given IDs, sorted by path', () => {
    const index = indexOf({
      'c.md': PASSPORT,
      'b.md': '- [ ] Other ^ci-other',
      'a.md': '- [ ] Broken ^ck-aaaaaaaa',
    })
    expect(index.pathsWith(new Set([ID, 'ci-p3x7ka']))).toEqual(['a.md', 'c.md'])
    expect(index.pathsWith(new Set())).toEqual([])
  })

  it('returns the content without ranges and the place of a copy', () => {
    const index = new ChecklistIndex()
    set(index, 'a.md', list('- Trip\n- [ ] Passport ^ci-p3x7ka'), 5)
    expect(index.getChecklist(ID)).toStrictEqual({
      id: ID,
      content: {
        preamble: [{ kind: 'bullet', depth: 0, text: 'Trip' }],
        items: [{ id: 'ci-p3x7ka', depth: 0, state: ' ', text: 'Passport', lines: [] }],
      },
      copies: [{ path: 'a.md', mtime: 5, listRange: { start: 0, end: 2 }, idLine: 3 }],
    })
  })

  it('takes the content from the higher of two copies in one note', () => {
    const index = indexOf({ 'a.md': `${list('- [ ] First')}\n${list('- [ ] Second')}` })
    expect(index.locations(ID).map(({ idLine }) => idLine)).toEqual([2, 6])
    expect(firstText(index)).toBe('First')
  })

  it('takes the content from the newest copy', () => {
    const index = new ChecklistIndex()
    set(index, 'a.md', list('- [ ] Old'), 1)
    set(index, 'b.md', list('- [ ] New'), 2)
    expect(firstText(index)).toBe('New')
  })

  it('breaks an mtime tie by the code point order of the path', () => {
    const index = indexOf({ 'a.md': list('- [ ] Lower'), 'B.md': list('- [ ] Upper') })
    expect(firstText(index)).toBe('Upper')
    expect(index.locations(ID).map(({ path }) => path)).toEqual(['B.md', 'a.md'])
  })

  it('orders paths by code point, not by UTF-16 code unit', () => {
    // U+1F600 is one code point above U+FF41, but its first UTF-16 unit (U+D83D) is below it.
    const index = indexOf({ '\u{1F600}.md': list('- [ ] Emoji'), '\uFF41.md': list('- [ ] Wide') })
    expect(firstText(index)).toBe('Wide')
    expect(index.locations(ID).map(({ path }) => path)).toEqual(['\uFF41.md', '\u{1F600}.md'])
  })

  it('returns list items and mirrors of an item sorted by path', () => {
    const index = indexOf({ 'b.md': '- [x] Passport ^ci-p3x7ka\n', 'a.md': PASSPORT })
    const content = { state: ' ', text: 'Passport', lines: [] }
    expect(index.occurrences('ci-p3x7ka')).toStrictEqual([
      {
        kind: 'item',
        path: 'a.md',
        mtime: 1,
        range: { start: 0, end: 1 },
        checklistId: ID,
        content,
      },
      {
        kind: 'mirror',
        path: 'b.md',
        mtime: 1,
        range: { start: 0, end: 1 },
        content: { ...content, state: 'x' },
      },
    ])
  })

  it('sorts the occurrences in one note by line', () => {
    const index = indexOf({ 'a.md': `- [ ] Passport ^ci-p3x7ka\n\n${PASSPORT}` })
    expect(index.occurrences('ci-p3x7ka')).toMatchObject([
      { kind: 'mirror', range: { start: 0 } },
      { kind: 'item', range: { start: 2 } },
    ])
  })

  it('omits the id key of an item without an ID', () => {
    const index = indexOf({ 'a.md': list('- [ ] New') })
    expect(index.getChecklist(ID)?.content.items).toStrictEqual([
      { depth: 0, state: ' ', text: 'New', lines: [] },
    ])
  })

  it('reports a repeated item ID in one copy as a mirror of that checklist', () => {
    const index = indexOf({ 'a.md': list('- [ ] A ^ci-p3x7ka\n- [ ] B ^ci-p3x7ka') })
    expect(index.occurrences('ci-p3x7ka')).toMatchObject([
      { kind: 'item', checklistId: ID, range: { start: 0 } },
      { kind: 'mirror', checklistId: ID, range: { start: 1 } },
    ])
  })

  it('leaves the owner of an ID listed in two checklists to sync', () => {
    const index = indexOf({
      'a.md': PASSPORT,
      'b.md': list('- [ ] Passport ^ci-p3x7ka', 'ck-bbbbbbbb'),
    })
    expect(index.occurrences('ci-p3x7ka')).toMatchObject([
      { kind: 'item', checklistId: ID },
      { kind: 'item', checklistId: 'ck-bbbbbbbb' },
    ])
  })

  it('replaces the entry of a note that is set again', () => {
    const index = indexOf({ 'a.md': PASSPORT })
    set(index, 'a.md', 'no list\n')
    expect(index.getChecklist(ID)).toBeUndefined()
    expect(index.occurrences('ci-p3x7ka')).toEqual([])
  })

  it('forgets the copies and occurrences of a removed note', () => {
    const index = indexOf({ 'a.md': PASSPORT })
    index.removeNote('a.md')
    expect(index.listChecklists()).toEqual([])
    expect(index.occurrences('ci-p3x7ka')).toEqual([])
  })

  it('moves a renamed note over an existing entry', () => {
    const index = indexOf({ 'a.md': PASSPORT, 'b.md': list('- [ ] Other', 'ck-bbbbbbbb') })
    expect(index.renameNote('a.md', 'b.md')).toBe(true)
    expect(index.listChecklists().map(({ id }) => id)).toEqual([ID])
    expect(index.locations(ID).map(({ path }) => path)).toEqual(['b.md'])
    expect(index.occurrences('ci-p3x7ka').map(({ path }) => path)).toEqual(['b.md'])
  })

  it('changes nothing when the renamed note is unknown', () => {
    const index = indexOf({ 'a.md': PASSPORT })
    expect(index.renameNote('x.md', 'a.md')).toBe(false)
    expect(index.locations(ID).map(({ path }) => path)).toEqual(['a.md'])
  })

  it('lists checklists sorted by ID', () => {
    const index = indexOf({
      'a.md': list('- [ ] B', 'ck-bbbbbbbb'),
      'b.md': list('- [ ] A'),
    })
    expect(index.listChecklists().map(({ id }) => id)).toEqual([ID, 'ck-bbbbbbbb'])
  })

  it('counts the IDs of all notes as used, also of a disabled copy', () => {
    const broken = '- [ ] Visa ^ci-v4b2mq\n^ck-bbbbbbbb\n'
    const index = indexOf({ 'a.md': PASSPORT, 'b.md': broken })
    expect(index.getChecklist('ck-bbbbbbbb')).toBeUndefined()
    expect(index.usedIds()).toEqual(new Set([ID, 'ci-p3x7ka', 'ck-bbbbbbbb', 'ci-v4b2mq']))
  })
})

describe('blockIdsIn', () => {
  it('finds checklist ID lines and item IDs, and ignores text without a caret', () => {
    const markdown = '- [ ] A ^ci-p3x7ka\nck-none ci-none ^todo\n^ck-aaaaaaaa\n'
    expect(blockIdsIn(markdown)).toEqual(new Set(['ci-p3x7ka', ID]))
  })
})
