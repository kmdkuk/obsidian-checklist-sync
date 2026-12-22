import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { seededRandom } from './random_fixture.js'
import { textChanges } from './text_changes.js'

function applied(oldText: string, newText: string): string {
  return EditorState.create({ doc: oldText })
    .update({ changes: [...textChanges(oldText, newText)] })
    .newDoc.toString()
}

/** Where a cursor ends up that is at `|` in the old text. */
function cursorAfter(oldText: string, newText: string): string {
  const anchor = oldText.indexOf('|')
  const doc = oldText.replace('|', '')
  const state = EditorState.create({ doc, selection: { anchor } })
  const { state: after } = state.update({ changes: [...textChanges(doc, newText)] })
  const { head } = after.selection.main
  const text = after.doc.toString()
  return `${text.slice(0, head)}|${text.slice(head)}`
}

describe('textChanges', () => {
  it('returns nothing for the same text', () => {
    expect(textChanges('a\nb', 'a\nb')).toEqual([])
  })

  it('replaces only the characters that differ in a line', () => {
    expect(textChanges('x\n- [ ] A ^ci-a\ny', 'x\n- [x] A ^ci-a\ny')).toEqual([
      { from: 5, to: 6, insert: 'x' },
    ])
  })

  it('changes several lines on their own', () => {
    expect(textChanges('- [ ] A\nkeep\n- [ ] B', '- [x] A\nkeep\n- [x] B')).toHaveLength(2)
  })

  it('adds and removes whole lines', () => {
    expect(textChanges('a\nb', 'a\nnew\nb')).toEqual([{ from: 1, to: 1, insert: '\nnew' }])
    expect(textChanges('a\nb\nc', 'a\nc')).toEqual([{ from: 1, to: 3, insert: '' }])
    expect(textChanges('a\nb', 'new\na\nb')).toEqual([{ from: 0, to: 0, insert: 'new\n' }])
    expect(textChanges('a\nb', 'b')).toEqual([{ from: 0, to: 2, insert: '' }])
  })

  it('does not split a character of two UTF-16 units', () => {
    expect(textChanges('- [🔥]', '- [🎉]')).toEqual([{ from: 3, to: 5, insert: '🎉' }])
    // These two share their second unit.
    expect(textChanges('\u{1F525}', '\u{1F925}')).toEqual([{ from: 0, to: 2, insert: '\u{1F925}' }])
  })

  it('keeps the cursor before a new ID that ends with the same character as the text', () => {
    expect(cursorAfter('- [ ] car|\n', '- [ ] car ^ci-k2d9wr\n')).toBe('- [ ] car| ^ci-k2d9wr\n')
  })

  it('keeps the cursor before a new ID when a line is added below', () => {
    expect(cursorAfter('- [ ] car|\nend', '- [ ] car ^ci-1r\n- [ ] new ^ci-2\nend')).toBe(
      '- [ ] car| ^ci-1r\n- [ ] new ^ci-2\nend',
    )
  })

  it('keeps the cursor in an item that changes while another one is added above', () => {
    expect(cursorAfter('- [ ] ca|r ^ci-a\nend', '- [ ] new ^ci-b\n- [x] car ^ci-a\nend')).toBe(
      '- [ ] new ^ci-b\n- [x] ca|r ^ci-a\nend',
    )
  })

  it('replaces the middle as a whole if the texts are too long to compare', () => {
    const lines = Array.from({ length: 1100 }, (_, i) => `old ${i}`)
    const newLines = lines.map((line) => `${line}!`)
    const [oldText, newText] = [lines.join('\n'), ['x', ...newLines].join('\n')]

    expect(textChanges(oldText, newText)).toHaveLength(1)
    expect(applied(oldText, newText)).toBe(newText)
  })

  it('always gives the new text', () => {
    const random = seededRandom(1)
    const text = (): string =>
      Array.from({ length: random.below(7) }, () =>
        random.pick(['', 'a', 'ab', 'ba', '- [ ] a', '- [ ] a ^ci-a', '- [x] b ^ci-a', '🔥', '🎉']),
      ).join('\n')
    for (let run = 0; run < 3000; run++) {
      const [oldText, newText] = [text(), text()]
      expect(applied(oldText, newText)).toBe(newText)
    }
  })
})
