import { describe, expect, it } from 'vitest'
import { skippedItems, withBehind, withMovedNote } from './behind.js'
import { parseNote } from './checklist_parser.js'
import { itemLines } from './state_writer.js'
import { EMPTY_BASE, type SyncBase } from './sync_base.js'

const NOTHING: ReadonlyMap<string, string> = new Map()
const BASE: SyncBase = { ...EMPTY_BASE, behind: new Map([['a.md', new Map([['ci-a', ' ']])]]) }

function brokenIn(markdown: string): readonly string[] {
  return Array.from(skippedItems(markdown, itemLines(parseNote(markdown))).broken)
}

describe('skippedItems', () => {
  it('finds nothing in a healthy note', () => {
    expect(brokenIn('- [ ] A ^ci-a\n- [ ] A ^ci-a\n\n^ck-a\n\n- [ ] B ^ci-b')).toEqual([])
  })

  it('finds every item of a copy with a broken marker', () => {
    expect(brokenIn('- [ ] A ^ci-a\n- [ ] B ^ci-b!\n\n^ck-a')).toEqual(['ci-a', 'ci-b'])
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

    expect(skippedItems(markdown, itemLines(parseNote(markdown)))).toEqual({
      broken: new Set(['ci-b']),
      hidden: new Set(['ci-a', 'ci-d']),
    })
  })
})

describe('withBehind', () => {
  it('adds entries but keeps the state of an existing one', () => {
    const added = new Map([
      ['ci-a', 'x'],
      ['ci-b', 'x'],
    ])

    expect(
      withBehind(BASE, [{ path: 'a.md', added, replaced: NOTHING, cleared: new Set() }]).behind,
    ).toEqual(
      new Map([
        [
          'a.md',
          new Map([
            ['ci-a', ' '],
            ['ci-b', 'x'],
          ]),
        ],
      ]),
    )
  })

  it('replaces the state of an existing entry after a failed write', () => {
    const update = {
      added: NOTHING,
      replaced: new Map([['ci-a', '-']]),
      cleared: new Set(['ci-a']),
    }

    expect(withBehind(BASE, [{ ...update, path: 'a.md' }]).behind).toEqual(
      new Map([['a.md', new Map([['ci-a', '-']])]]),
    )
  })

  it('drops a note without entries', () => {
    const update = { path: 'a.md', added: NOTHING, replaced: NOTHING, cleared: new Set(['ci-a']) }

    expect(withBehind(BASE, [update]).behind.size).toBe(0)
  })

  it('returns the same base if nothing changes', () => {
    const update = { added: NOTHING, replaced: NOTHING, cleared: new Set(['ci-b']) }

    expect(
      withBehind(BASE, [
        { ...update, path: 'a.md' },
        { ...update, path: 'b.md' },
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
