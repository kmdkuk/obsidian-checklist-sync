import { describe, expect, it } from 'vitest'
import { parseNote } from './checklist_parser.js'
import { itemsWithUserId, withNewItemIds } from './new_items.js'

/** Gives the IDs `ci-000000`, `ci-111111` and so on. */
function countingBytes(): (length: number) => Uint8Array {
  let next = 0
  return (length) => new Uint8Array(length).fill(next++)
}

function withIds(markdown: string, avoid: readonly string[] = []): string {
  return withNewItemIds(markdown, new Set(avoid), {}, countingBytes())
}

describe('withNewItemIds', () => {
  it('adds an ID to every new item of a checklist', () => {
    expect(withIds('- [ ] a\n  - note\n  - [x] b\n- [ ] c ^ci-c\n\n^ck-one')).toBe(
      '- [ ] a ^ci-000000\n  - note\n  - [x] b ^ci-111111\n- [ ] c ^ci-c\n\n^ck-one',
    )
  })

  it('keeps spaces at the end of the line, and line endings', () => {
    expect(withIds('- [ ] a \t\r\n\r\n^ck-one\r\n')).toBe(
      '- [ ] a \t ^ci-000000\r\n\r\n^ck-one\r\n',
    )
  })

  it.each([
    ['an item without text', '- [ ] a ^ci-a\n- [ ] \n- [ ]\n\n^ck-one'],
    ['an item with a block ID of the user', '- [ ] a ^todo\n\n^ck-one'],
    ['a list without a checklist ID', '- [ ] a\n'],
    ['a copy with a broken marker', '- [ ] a\n- [ ] b ^ci-b_\n\n^ck-one'],
  ])('leaves %s alone', (_, markdown) => {
    expect(withIds(markdown)).toBe(markdown)
  })

  it('avoids the given IDs and those in the note, ignoring case', () => {
    const markdown = '- [ ] a\n- [ ] b ^ci-111111\n\n^ck-one'

    expect(withNewItemIds(markdown, new Set(['CI-000000']), {}, countingBytes())).toContain(
      '- [ ] a ^ci-222222\n',
    )
  })
})

describe('itemsWithUserId', () => {
  it('finds new items whose line ends with a block ID of the user', () => {
    const markdown = '- [ ] a\n- [ ] b ^todo\n- [ ] c ^ci-c\n\n^ck-one\n\n- [ ] d ^other'

    expect(itemsWithUserId(markdown, parseNote(markdown))).toEqual([{ line: 1, text: 'b ^todo' }])
  })
})
