import { describe, expect, it } from 'vitest'
import { itemLines, NOT_BEHIND, skippedIds, withBehind, withMovedNote } from './behind.js'
import { parseNote } from './checklist_parser.js'
import { type BehindNote, EMPTY_BASE, type SyncBase } from './sync_base.js'

/** Items with only a state. */
function items(states: Readonly<Record<string, string>>): BehindNote {
  const entries = Object.entries(states).map(
    ([id, state]) => [id, { state, text: 'A', lines: [] }] as const,
  )
  return { items: new Map(entries), checklists: new Map() }
}

/** A checklist with these items. */
function checklist(id: string, ...itemIds: readonly string[]): BehindNote {
  const structure = itemIds.map((itemId) => ({ id: itemId, depth: 0 }))
  return { items: new Map(), checklists: new Map([[id, { preamble: [], items: structure }]]) }
}

const BASE: SyncBase = { ...EMPTY_BASE, behind: new Map([['a.md', items({ 'ci-a': ' ' })]]) }

function brokenIn(markdown: string): readonly string[] {
  return Array.from(skippedIds(markdown, parseNote(markdown)).broken)
}

describe('skippedIds', () => {
  it('finds nothing in a healthy note', () => {
    expect(brokenIn('- [ ] A ^ci-a\n- [ ] A ^ci-a\n\n^ck-a\n\n- [ ] B ^ci-b')).toEqual([])
  })

  it('finds the ID and every item of a copy with a broken marker', () => {
    expect(brokenIn('- [ ] A ^ci-a\n- [ ] B ^ci-b!\n\n^ck-a')).toEqual(['ci-a', 'ci-b', 'ck-a'])
  })

  it('finds an ID on a line without a checkbox', () => {
    expect(brokenIn('- A ^ci-a')).toEqual(['ci-a'])
  })

  it('finds an ID with more text after it', () => {
    expect(brokenIn('- [ ] A ^ci-a more')).toEqual(['ci-a'])
  })

  it('does not count links to an item', () => {
    expect(brokenIn('See [[Note#^ci-a]], ![[Note#^ci-a]] and [x](Note.md#^ci-a)')).toEqual([])
  })

  it('finds a broken line next to a healthy one', () => {
    expect(brokenIn('- [ ] A ^ci-a\n\n- [xx] A ^ci-a')).toEqual(['ci-a'])
  })

  it('keeps items apart that are only in code blocks or frontmatter', () => {
    const markdown = '---\na: ^ci-a\n---\n- B ^ci-b\n- [ ] C ^ci-c\n```\n^ci-b ^ci-c ^ci-d\n```'

    expect(skippedIds(markdown, parseNote(markdown))).toEqual({
      broken: new Set(['ci-b']),
      hidden: new Set(['ci-a', 'ci-d']),
    })
  })
})

describe('withBehind', () => {
  const update = {
    path: 'a.md',
    added: NOT_BEHIND,
    replaced: NOT_BEHIND,
    cleared: new Set<string>(),
  }

  it('adds entries but keeps the content of an existing one', () => {
    const added = items({ 'ci-a': 'x', 'ci-b': 'x' })

    expect(withBehind(BASE, [{ ...update, added }]).behind).toEqual(
      new Map([['a.md', items({ 'ci-a': ' ', 'ci-b': 'x' })]]),
    )
  })

  it('replaces the content of an existing entry after a failed write', () => {
    const replaced = items({ 'ci-a': '-' })

    expect(withBehind(BASE, [{ ...update, replaced, cleared: new Set(['ci-a']) }]).behind).toEqual(
      new Map([['a.md', replaced]]),
    )
  })

  it('handles checklists in the same way', () => {
    const first = withBehind(EMPTY_BASE, [{ ...update, added: checklist('ck-a', 'ci-a') }])
    const second = withBehind(first, [{ ...update, added: checklist('ck-a', 'ci-b') }])

    expect(first.behind).toEqual(new Map([['a.md', checklist('ck-a', 'ci-a')]]))
    expect(second).toBe(first)
    expect(withBehind(first, [{ ...update, cleared: new Set(['ck-a']) }]).behind.size).toBe(0)
  })

  it('drops a note without entries', () => {
    expect(withBehind(BASE, [{ ...update, cleared: new Set(['ci-a']) }]).behind.size).toBe(0)
  })

  it('returns the same base if nothing changes', () => {
    const cleared = new Set(['ci-b'])

    expect(
      withBehind(BASE, [
        { ...update, cleared },
        { ...update, path: 'b.md', cleared },
      ]),
    ).toBe(BASE)
  })
})

describe('withMovedNote', () => {
  it('moves the entries to the new path', () => {
    expect(Array.from(withMovedNote(BASE, 'a.md', 'b.md').behind.keys())).toEqual(['b.md'])
  })

  it('drops the entries without a new path', () => {
    expect(withMovedNote(BASE, 'a.md').behind.size).toBe(0)
  })

  it('returns the same base for a note without entries', () => {
    expect(withMovedNote(BASE, 'b.md', 'c.md')).toBe(BASE)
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
