import { describe, expect, it } from 'vitest'
import { blockIdsIn, ChecklistIndex } from './checklist_index.js'
import { parseNote } from './checklist_parser.js'
import { makeChecklistSynced } from './make_synced.js'
import { BROKEN, change, list, mirror, synced } from './state_sync_fixture.js'
import { applyEdits } from './text_edit_fixture.js'
import { type UnsyncResult, unsyncChecklist } from './unsync.js'

const NOT_SYNCED: UnsyncResult = { kind: 'not-in-synced-checklist' }

function unsynced(markdown: string, cursorLine = 0): string {
  const result = unsyncChecklist(markdown, cursorLine)
  if (result.kind !== 'edits') {
    throw new Error(`Expected edits, got ${result.kind}`)
  }
  return applyEdits(markdown, result.edits)
}

describe('unsyncChecklist', () => {
  it('removes the item IDs and the checklist ID line', () => {
    expect(unsynced('- [ ] A ^ci-a\n- [x] B ^ci-b\n\n^ck-abc')).toBe('- [ ] A\n- [x] B')
  })

  it('keeps states, text, nesting, markers, the preamble and continuation lines', () => {
    const markdown =
      '- Bring\n* [x] A ^ci-a\n  more\n  1. [-] B ^ci-b\n- [🔥] C ^ci-c\n  - plain\n\n^ck-abc\n'

    expect(unsynced(markdown)).toBe('- Bring\n* [x] A\n  more\n  1. [-] B\n- [🔥] C\n  - plain\n')
  })

  it.each([
    ['without a final newline', '- [ ] A\n- [x] B', 0],
    ['with a final newline', '- [ ] A\n- [x] B\n', 0],
    ['with a blank line and text below', '- [ ] A\n\nText\n', 0],
    ['with CRLF', '- [ ] A\r\n- [ ] B\r\n\r\nText\r\n', 0],
    ['after frontmatter', '---\na: 1\n---\n- [ ] A\n', 3],
  ])('gives back the original of a list made synced %s', (_, markdown, line) => {
    const made = makeChecklistSynced(markdown, line, new Set())
    if (made.kind !== 'edits') {
      throw new Error(`Expected edits, got ${made.kind}`)
    }

    expect(unsynced(applyEdits(markdown, made.edits), line)).toBe(markdown)
  })

  it('changes nothing outside the copy', () => {
    const before = 'Text ^ci-x\n\n- [ ] Mirror ^ci-a\n\n'
    const after = '\n\n- [ ] A ^ci-a\n\n^ck-abc\n\nMore\n- [ ] Mirror ^ci-b\n'
    const copy = '- [ ] A ^ci-a\n- [ ] B ^ci-b'

    expect(unsynced(`${before}${copy}\n\n^ck-abc${after}`, 4)).toBe(
      `${before}- [ ] A\n- [ ] B${after}`,
    )
  })

  it.each([
    ['a list line', '- [ ] A ^ci-a\n  more\n\n^ck-abc', 0],
    ['a continuation line', '- [ ] A ^ci-a\n  more\n\n^ck-abc', 1],
    ['the ID line', '- [ ] A ^ci-a\n  more\n\n^ck-abc', 3],
    ['a list without tasks', '- plain\n\n^ck-abc', 0],
  ])('works with the cursor on %s', (_, markdown, line) => {
    expect(unsyncChecklist(markdown, line).kind).toBe('edits')
  })

  it.each([
    ['the blank line above the ID line', '- [ ] A ^ci-a\n\n^ck-abc', 1],
    ['a paragraph', 'Text\n\n- [ ] A ^ci-a\n\n^ck-abc', 0],
    ['a normal list', '- [ ] A', 0],
    ['a mirror outside a checklist', '- [ ] A ^ci-a', 0],
    ['a fenced code block', '```\n- [ ] A ^ci-a\n\n^ck-abc\n```', 1],
    ['an ID line in a fenced code block', '```\n- [ ] A ^ci-a\n\n^ck-abc\n```', 3],
    ['frontmatter', '---\n- [ ] A ^ci-a\n\n^ck-abc\n---', 1],
    ['an indented line above the first item', '  text\n- [ ] A ^ci-a\n\n^ck-abc', 0],
    ['an ID line without a list', 'Text\n\n^ck-abc', 2],
    ['a line after the end', '- [ ] A ^ci-a\n\n^ck-abc', 3],
    ['a negative line', '- [ ] A ^ci-a\n\n^ck-abc', -1],
  ])('refuses the cursor on %s', (_, markdown, line) => {
    expect(unsyncChecklist(markdown, line)).toEqual(NOT_SYNCED)
  })

  it('refuses the part of a loose list above the blank line', () => {
    expect(unsyncChecklist('- [ ] A ^ci-a\n\n- [ ] B ^ci-b\n\n^ck-abc', 0)).toEqual(NOT_SYNCED)
  })

  it('unsyncs only the part of a loose list below the blank line', () => {
    expect(unsynced('- [ ] A ^ci-a\n\n- [ ] B ^ci-b\n\n^ck-abc', 2)).toBe(
      '- [ ] A ^ci-a\n\n- [ ] B',
    )
  })

  it.each([
    ['text', 'Text'],
    ['another list', '- [ ] C'],
    ['a heading', '# Heading'],
    ['a code fence', '```\n```'],
  ])('keeps the blank line when %s directly follows the ID line', (_, next) => {
    expect(unsynced(`- [ ] A ^ci-a\n\n^ck-abc\n${next}`)).toBe(`- [ ] A\n\n${next}`)
  })

  it.each([
    ['directly', '^ck-def', '- [ ] A\n\n\n^ck-def'],
    ['after a blank line', '\n^ck-def', '- [ ] A\n\n\n\n^ck-def'],
  ])('does not connect the list to another ID line that follows %s', (_, next, expected) => {
    const markdown = unsynced(`- [ ] A ^ci-a\n\n^ck-abc\n${next}`)

    expect(markdown).toBe(expected)
    expect(parseNote(markdown).checklists).toEqual([])
  })

  it('treats a line of spaces below the ID line as blank', () => {
    expect(unsynced('- [ ] A ^ci-a\n\n^ck-abc\n  \nText')).toBe('- [ ] A\n  \nText')
  })

  it.each([
    ['- [ ] A\t^ci-a', '- [ ] A'],
    ['- [ ] A ^ci-a  \t', '- [ ] A'],
    ['- [ ] A  ^ci-a', '- [ ] A '],
    ['- [ ] A ^ci-a   ^ci-b', '- [ ] A'],
    ['- [ ] A ^ci-a ^ci-b', '- [ ] A'],
    ['- [ ] ^ci-a', '- [ ] '],
    ['- [ ] ^ci-a ^ci-b', '- [ ] '],
    ['- [ ] A ^ci-a_b', '- [ ] A'],
    ['- [ ] A ^ci-', '- [ ] A'],
    ['- [ ] A ^todo ^ci-a', '- [ ] A ^todo'],
    ['- [ ] A ^ci-a ^todo', '- [ ] A ^ci-a ^todo'],
    ['- [ ] A^ci-a', '- [ ] A^ci-a'],
    ['- [ ] A ^ci-a text', '- [ ] A ^ci-a text'],
    ['- ^ci-a', '- '],
    ['- plain ^ci-a', '- plain'],
  ])('turns the line "%s" into "%s"', (line, expected) => {
    expect(unsynced(`${line}\n\n^ck-abc`)).toBe(expected)
  })

  it.each(['^ck-a_b', '  ^ck-abc  '])('removes the ID line "%s"', (idLine) => {
    expect(unsynced(`- [ ] A ^ci-a\n\n${idLine}`)).toBe('- [ ] A')
  })

  it('removes the ID of a mirror inside the copy', () => {
    expect(unsynced('- [ ] A ^ci-a\n- [ ] A ^ci-a\n\n^ck-abc')).toBe('- [ ] A\n- [ ] A')
  })

  it('leaves no checklist, mirror or diagnostic', () => {
    const markdown = '- ^ci-x\n- [ ] A ^ci-a\n- [ ] A ^ci-a\n  more ^ci-b_\n\n^ck-abc'

    expect(parseNote(unsynced(markdown))).toEqual({
      checklists: [],
      mirrors: [],
      diagnostics: [],
    })
  })

  it('takes the note out of the index for its old IDs', () => {
    const index = new ChecklistIndex()
    const setNote = (markdown: string): void =>
      index.setNote('a.md', 1, parseNote(markdown), blockIdsIn(markdown))
    setNote(list(' '))

    setNote(unsynced(list(' ')))

    expect(index.pathsWith(new Set(['ck-a', 'ci-a', 'ci-b']))).toEqual([])
  })
})

describe('sync after unsyncing a copy', () => {
  const notes = { 'a.md': list(' '), 'b.md': list(' '), 'mirror.md': mirror(' ') }

  it('does not send a change in the unsynced copy to the others', async () => {
    const { io, sync } = await synced(notes)
    const normal = unsynced(list(' '))
    await change(io, sync, 'a.md', normal)

    await change(io, sync, 'a.md', normal.replace('[ ]', '[x]'))

    expect([io.text('b.md'), io.text('mirror.md')]).toEqual([list(' '), mirror(' ')])
  })

  it('does not send a change in another copy to the unsynced one', async () => {
    const { io, sync } = await synced(notes)
    await change(io, sync, 'a.md', unsynced(list(' ')))

    await change(io, sync, 'b.md', list('x'))

    expect(io.text('a.md')).toBe(unsynced(list(' ')))
    expect(io.text('mirror.md')).toBe(mirror('x'))
  })

  it('leaves a copy unsynced just before sync writes to it', async () => {
    const { io, sync } = await synced(notes)
    io.beforeWrite = (path) => {
      if (path === 'a.md') {
        io.set('a.md', unsynced(list(' ')))
      }
    }

    await change(io, sync, 'b.md', list('x'))
    // The unsync is an edit, so its own sync follows.
    await sync.noteChanged('a.md')

    expect([io.text('a.md'), io.text('b.md')]).toEqual([unsynced(list(' ')), list('x')])
    expect(sync.base.behind.has('a.md')).toBe(false)
  })

  it('forgets that an unsynced broken copy lagged behind', async () => {
    const { io, sync } = await synced(notes)
    io.set('a.md', BROKEN)
    await change(io, sync, 'b.md', list('x'))
    expect(sync.base.behind.has('a.md')).toBe(true)

    await change(io, sync, 'a.md', unsynced(BROKEN))

    expect(sync.base.behind.has('a.md')).toBe(false)
  })

  it('keeps syncing the other copy of the same note', async () => {
    const two = `${list(' ')}\n${list(' ')}`
    const { io, sync } = await synced({ 'a.md': two, 'b.md': list(' ') })
    await change(io, sync, 'a.md', unsynced(two))

    await change(io, sync, 'b.md', list('x'))

    expect(io.text('a.md')).toBe(`${unsynced(list(' '))}\n${list('x')}`)
  })
})
