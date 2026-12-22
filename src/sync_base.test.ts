import { describe, expect, it } from 'vitest'
import type { ItemContent } from './checklist_parser.js'
import {
  baseFromData,
  baseToData,
  EMPTY_BASE,
  prunedBase,
  type SyncBase,
  withChecklists,
  withItems,
} from './sync_base.js'

const PASSPORT: ItemContent = {
  state: 'x',
  text: 'Passport',
  lines: [{ kind: 'bullet', depth: -1, text: 'expires 2030' }],
}

const BASE: SyncBase = {
  checklists: new Map([
    [
      'ck-a',
      {
        preamble: [{ kind: 'text', depth: 0, text: 'Trip' }],
        items: [{ id: 'ci-a', depth: 0 }],
      },
    ],
  ]),
  items: new Map([['ci-a', PASSPORT]]),
  behind: new Map([
    [
      'b.md',
      {
        items: new Map([['ci-a', { ...PASSPORT, state: ' ' }]]),
        checklists: new Map([['ck-a', { preamble: [], items: [{ id: 'ci-b', depth: 0 }] }]]),
      },
    ],
  ]),
}

describe('baseFromData', () => {
  it('reads back what baseToData wrote as JSON', () => {
    const data: unknown = JSON.parse(JSON.stringify(baseToData(BASE)))

    expect(baseFromData(data)).toEqual(BASE)
  })

  it.each([undefined, null, 'x', [1], {}, { checklists: 1, items: [] }])(
    'returns an empty base for %j',
    (data) => {
      expect(baseFromData(data)).toEqual(EMPTY_BASE)
    },
  )

  it('drops invalid items and keeps the others', () => {
    const items = {
      'ci-a': PASSPORT,
      'ci-emoji': { ...PASSPORT, state: '🔥' },
      'ci-no-state': { text: 'x', lines: [] },
      'ci-long-state': { ...PASSPORT, state: 'xx' },
      'ci-empty-state': { ...PASSPORT, state: '' },
      'ci-text': { ...PASSPORT, text: 1 },
      'ci-lines': { ...PASSPORT, lines: [{ kind: 'other', depth: 0, text: '' }] },
      'ci-null': null,
      ci_bad: PASSPORT,
    }

    expect(Array.from(baseFromData({ items }).items.keys())).toEqual(['ci-a', 'ci-emoji'])
  })

  it('drops invalid checklists and keeps the others', () => {
    const checklists = {
      'ck-a': { preamble: [], items: [] },
      'ck-no-items': { preamble: [] },
      'ck-item-id': { preamble: [], items: [{ id: 'x', depth: 0 }] },
      'ck-depth': { preamble: [], items: [{ id: 'ci-a', depth: -1 }] },
      'ck-preamble': { preamble: [1], items: [] },
      'ci-a': { preamble: [], items: [] },
    }

    expect(Array.from(baseFromData({ checklists }).checklists.keys())).toEqual(['ck-a'])
  })
})

describe('baseFromData for notes that are behind', () => {
  it('reads data without them', () => {
    expect(baseFromData({ items: { 'ci-a': PASSPORT } }).behind).toEqual(new Map())
  })

  it('drops invalid entries and keeps the others', () => {
    const behind = {
      'a.md': {
        items: { 'ci-a': PASSPORT, 'ci-b': { ...PASSPORT, state: 'xx' }, other: PASSPORT },
        checklists: { 'ck-a': { preamble: [], items: [] }, 'ck-b': 1 },
      },
      'b.md': { items: { 'ci-a': 'x' } },
      'c.md': null,
      // The format before the text was synced.
      'd.md': { 'ci-a': ' ' },
    }

    expect(baseFromData({ behind }).behind).toEqual(
      new Map([
        [
          'a.md',
          {
            items: new Map([['ci-a', PASSPORT]]),
            checklists: new Map([['ck-a', { preamble: [], items: [] }]]),
          },
        ],
      ]),
    )
  })
})

describe('withItems', () => {
  it('adds and replaces items without changing the original', () => {
    const changed = withItems(BASE, new Map([['ci-a', { ...PASSPORT, state: ' ' }]]))

    expect(changed.items.get('ci-a')?.state).toBe(' ')
    expect(BASE.items.get('ci-a')?.state).toBe('x')
  })

  it('returns the same base if there is nothing to add', () => {
    expect(withItems(BASE, new Map())).toBe(BASE)
  })
})

describe('withChecklists', () => {
  it('stores IDs and depths and leaves out items without an ID', () => {
    const items = [
      { id: 'ci-a', depth: 0, ...PASSPORT },
      { depth: 1, ...PASSPORT },
    ]
    const base = withChecklists(EMPTY_BASE, new Map([['ck-a', { preamble: [], items }]]))

    expect(base.checklists.get('ck-a')).toStrictEqual({
      preamble: [],
      items: [{ id: 'ci-a', depth: 0 }],
    })
  })
})

describe('prunedBase', () => {
  const PATHS = new Set(['b.md'])

  it('drops the entries that are not used', () => {
    const [[path, note] = ['', undefined]] = BASE.behind

    expect(prunedBase(BASE, new Set(['ck-a']), PATHS)).toEqual({
      ...BASE,
      items: new Map(),
      behind: new Map([[path, { ...note, items: new Map() }]]),
    })
    expect(prunedBase(BASE, new Set(['ci-a']), PATHS)).toEqual({
      ...BASE,
      checklists: new Map(),
      behind: new Map([[path, { ...note, checklists: new Map() }]]),
    })
  })

  it('drops notes that are not known', () => {
    const pruned = prunedBase(BASE, new Set(['ck-a', 'ci-a']), new Set(['a.md']))

    expect(pruned).toEqual({ ...BASE, behind: new Map() })
  })

  it('returns the same base if every entry is used', () => {
    expect(prunedBase(BASE, new Set(['ck-a', 'ci-a', 'ci-other']), PATHS)).toBe(BASE)
  })
})
