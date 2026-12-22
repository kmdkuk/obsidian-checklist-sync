import { describe, expect, it } from 'vitest'
import type { RandomBytes } from './block_id.js'
import { parseNote } from './checklist_parser.js'
import { type MakeSyncedResult, makeChecklistSynced, type TextEdit } from './make_synced.js'
import { splitNote } from './note_lines.js'

/** Bytes 0, 1, 2, ...: IDs are `ci-012345`, `ci-6789ab`, ... and then the `ck-` ID. */
function countingBytes(): RandomBytes {
  let next = 0
  return (length) => Uint8Array.from({ length }, () => next++ % 252)
}

/** Editor transactions need edits that do not overlap; `applyEdits` also needs them in order. */
function assertOrdered(edits: readonly TextEdit[]): void {
  for (const [i, { from }] of edits.entries()) {
    const to = edits[i - 1]?.to
    if (to && (to.line > from.line || (to.line === from.line && to.ch > from.ch))) {
      throw new Error(`Edit ${i} overlaps the one before it or is out of order`)
    }
  }
}

function applyEdits(markdown: string, edits: readonly TextEdit[]): string {
  assertOrdered(edits)
  const { lines, eols } = splitNote(markdown)
  const offset = ({ line, ch }: TextEdit['from']): number =>
    lines.slice(0, line).reduce((sum, text, i) => sum + text.length + (eols[i]?.length ?? 0), ch)
  // From the end, so that the offsets above stay valid.
  return [...edits]
    .reverse()
    .reduce(
      (text, edit) => text.slice(0, offset(edit.from)) + edit.text + text.slice(offset(edit.to)),
      markdown,
    )
}

/** The n-th call returns only `values[n]`, so each call of one value makes the same ID. */
function repeatedBytes(...values: readonly number[]): RandomBytes {
  let call = 0
  return (length) => new Uint8Array(length).fill(values[call++] ?? 0)
}

function run(markdown: string, cursorLine = 0, usedIds: readonly string[] = []): MakeSyncedResult {
  return makeChecklistSynced(markdown, cursorLine, new Set(usedIds), countingBytes())
}

function synced(markdown: string, cursorLine = 0, usedIds: readonly string[] = []): string {
  const result = run(markdown, cursorLine, usedIds)
  if (result.kind !== 'edits') {
    throw new Error(`Expected edits, got ${result.kind}`)
  }
  return applyEdits(markdown, result.edits)
}

const NOT_IN_CHECKLIST = { kind: 'not-in-checklist' }
const ALREADY_SYNCED = { kind: 'already-synced' }

describe('makeChecklistSynced', () => {
  it('adds item IDs and a checklist ID line', () => {
    expect(synced('- [ ] A\n- [x] B')).toBe(
      '- [ ] A ^ci-012345\n- [x] B ^ci-6789ab\n\n^ck-cdefghij',
    )
  })

  it('produces one healthy copy with all items', () => {
    const { checklists, diagnostics } = parseNote(synced('- [ ] A\n- [x] B'))

    expect(diagnostics).toEqual([])
    expect(checklists).toHaveLength(1)
    expect(checklists[0]?.items.map(({ id }) => id)).toEqual(['ci-012345', 'ci-6789ab'])
  })

  it('makes one edit for a last line that gets an item ID', () => {
    expect(run('- [ ] A')).toEqual({
      kind: 'edits',
      edits: [
        {
          from: { line: 0, ch: 7 },
          to: { line: 0, ch: 7 },
          text: ' ^ci-012345\n\n^ck-6789abcd',
        },
      ],
    })
  })

  it.each([
    ['a preamble bullet', '- Bring\n- [ ] A', 0],
    ['a continuation line', '- [ ] A\n  more', 1],
  ])('works with the cursor on %s', (_, markdown, line) => {
    expect(run(markdown, line).kind).toBe('edits')
  })

  it('uses the blank line before the following text', () => {
    expect(synced('- [ ] A\n\nText')).toBe('- [ ] A ^ci-012345\n\n^ck-6789abcd\n\nText')
  })

  it.each(['Text', '# Heading'])('adds a blank line before a following %s', (next) => {
    expect(synced(`- [ ] A\n${next}`)).toBe(`- [ ] A ^ci-012345\n\n^ck-6789abcd\n\n${next}`)
  })

  it('gives IDs to every task line and leaves other lines', () => {
    const markdown = '- [ ] A\n  1. [ ] B\n  * [-] C\n+ [ ] D\n- plain\n  more'

    expect(synced(markdown)).toBe(
      '- [ ] A ^ci-012345\n  1. [ ] B ^ci-6789ab\n  * [-] C ^ci-cdefgh\n+ [ ] D ^ci-ijklmn\n' +
        '- plain\n  more\n\n^ck-opqrstuv',
    )
  })

  it('keeps an existing item ID', () => {
    expect(synced('- [ ] A ^ci-p3x7ka\n- [ ] B')).toBe(
      '- [ ] A ^ci-p3x7ka\n- [ ] B ^ci-012345\n\n^ck-6789abcd',
    )
  })

  it('adds only the checklist ID when every task has an item ID', () => {
    expect(synced('- [ ] A ^ci-p3x7ka')).toBe('- [ ] A ^ci-p3x7ka\n\n^ck-01234567')
  })

  it.each(['^todo', '^ck-abc', '^ci-a_b'])('refuses a task line ending with %s', (id) => {
    expect(run(`- [ ] A\n- [ ] B ${id}`)).toEqual({ kind: 'user-block-id', line: 1 })
  })

  it.each(['Fix ^abc$', 'See [^1]', 'Face ^(foo)'])('does not read "%s" as a block ID', (text) => {
    expect(synced(`- [ ] ${text}`)).toBe(`- [ ] ${text} ^ci-012345\n\n^ck-6789abcd`)
  })

  it.each([
    ['a blank line', '- [ ] A\n\nText', 1],
    ['a heading', '# Title\n- [ ] A', 0],
    ['a paragraph', 'Text\n- [ ] A', 0],
    ['a line after the end', '- [ ] A', 1],
    ['a negative line', '- [ ] A', -1],
    ['a list without tasks', '- A\n- B', 0],
    ['a fenced code block', '```\n- [ ] A\n```', 1],
    ['a ck- line in a fenced code block', '```\n- [ ] A\n\n^ck-abc\n```', 3],
    ['frontmatter', '---\n- [ ] A\n---', 1],
    ['a ck- line without a list', 'Text\n\n^ck-abc', 2],
    ['indented lines without a list item', '  text\n  more', 0],
    ['an indented line before the first list item', '  text\n- [ ] A', 0],
  ])('refuses the cursor on %s', (_, markdown, line) => {
    expect(run(markdown, line)).toEqual(NOT_IN_CHECKLIST)
  })

  it.each([
    ['in the list', 0],
    ['on the ID line', 2],
  ])('reports a synced checklist with the cursor %s', (_, line) => {
    expect(run('- [ ] A ^ci-p3x7ka\n\n^ck-k7f2m9qa', line)).toEqual(ALREADY_SYNCED)
  })

  it('reports a list with a broken checklist ID as synced', () => {
    expect(run('- [ ] A\n\n^ck-a_b')).toEqual(ALREADY_SYNCED)
  })

  it('reports a synced list without tasks', () => {
    expect(run('- plain\n\n^ck-k7f2m9qa')).toEqual(ALREADY_SYNCED)
  })

  it('syncs only the part of a loose list after the blank line', () => {
    expect(synced('- [ ] A\n\n- [ ] B', 2)).toBe('- [ ] A\n\n- [ ] B ^ci-012345\n\n^ck-6789abcd')
  })

  it('syncs only the part of a loose list before the blank line', () => {
    expect(synced('- [ ] A\n\n- [ ] B', 0)).toBe('- [ ] A ^ci-012345\n\n^ck-6789abcd\n\n- [ ] B')
  })

  it('uses CRLF in a CRLF note', () => {
    expect(synced('- [ ] A\r\nText')).toBe('- [ ] A ^ci-012345\r\n\r\n^ck-6789abcd\r\n\r\nText')
  })

  it('keeps one final newline', () => {
    expect(synced('- [ ] A\n')).toBe('- [ ] A ^ci-012345\n\n^ck-6789abcd\n')
  })

  it.each([
    ['- [ ] A   ', '- [ ] A ^ci-012345'],
    ['- [ ]', '- [ ] ^ci-012345'],
    ['- [ ]   ', '- [ ] ^ci-012345'],
  ])('replaces the trailing spaces of "%s"', (markdown, task) => {
    expect(synced(markdown)).toBe(`${task}\n\n^ck-6789abcd`)
  })

  it('adds the checklist ID after a last line that is not a task', () => {
    expect(synced('- [ ] A\n- plain')).toBe('- [ ] A ^ci-012345\n- plain\n\n^ck-6789abcd')
  })

  it('syncs a list after frontmatter', () => {
    expect(synced('---\na: 1\n---\n- [ ] A', 3)).toBe(
      '---\na: 1\n---\n- [ ] A ^ci-012345\n\n^ck-6789abcd',
    )
  })

  it('starts the list at the first list item', () => {
    expect(synced('  text\n- [ ] A', 1)).toBe('  text\n- [ ] A ^ci-012345\n\n^ck-6789abcd')
  })

  it('does not generate a used ID', () => {
    expect(synced('- [ ] A', 0, ['ci-012345'])).toBe('- [ ] A ^ci-6789ab\n\n^ck-cdefghij')
  })

  it('gives different item IDs when the random bytes repeat', () => {
    const result = makeChecklistSynced('- [ ] A\n- [ ] B', 0, new Set(), repeatedBytes(1, 1, 2, 3))

    expect(result.kind === 'edits' && applyEdits('- [ ] A\n- [ ] B', result.edits)).toBe(
      '- [ ] A ^ci-111111\n- [ ] B ^ci-222222\n\n^ck-33333333',
    )
  })

  it('does not generate a used checklist ID', () => {
    expect(synced('- [ ] A', 0, ['ck-6789abcd'])).toBe('- [ ] A ^ci-012345\n\n^ck-efghijkl')
  })

  it('does not generate a checklist ID that is in the note in uppercase', () => {
    const other = '\n\ntext\n\n- [ ] B\n\n^ck-6789ABCD'

    expect(synced(`- [ ] A${other}`)).toBe(`- [ ] A ^ci-012345\n\n^ck-efghijkl${other}`)
  })

  it.each([
    ['in the note', '- [ ] A\n\ntext ^ci-012345', [], 'ci-6789ab'],
    ['in the note in uppercase', '- [ ] A\n\ntext ^ci-6789AB', ['ci-012345'], 'ci-cdefgh'],
    ['used in uppercase', '- [ ] A', ['ci-012345', 'ci-6789AB'], 'ci-cdefgh'],
  ])('does not generate an ID that is %s', (_, markdown, usedIds, expected) => {
    expect(synced(markdown, 0, usedIds)).toContain(`- [ ] A ^${expected}\n`)
  })
})
