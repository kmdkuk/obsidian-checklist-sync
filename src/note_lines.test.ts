import { describe, expect, it } from 'vitest'
import {
  classifyLines,
  indentWidth,
  joinNote,
  type LineKind,
  lineDepths,
  replaceLines,
  splitNote,
} from './note_lines.js'

function kinds(...lines: string[]): LineKind[] {
  return classifyLines(lines).map(({ kind }) => kind)
}

describe('splitNote', () => {
  it.each(['', 'a', 'a\n', '\n\n', 'a\r\nb', 'a\nb\r\nc\n', 'a\rb\u2028c'])(
    'is undone by joinNote for %j',
    (markdown) => {
      expect(joinNote(splitNote(markdown))).toBe(markdown)
    },
  )

  it('gives an empty note one empty line', () => {
    expect(splitNote('')).toEqual({ lines: [''], eols: [''] })
  })

  it('gives a final newline a last empty line', () => {
    expect(splitNote('a\n')).toEqual({ lines: ['a', ''], eols: ['\n', ''] })
  })
})

describe('replaceLines', () => {
  it('uses CRLF for new lines in a CRLF note', () => {
    const note = replaceLines(splitNote('a\r\nb\r\nc'), 1, 2, ['x', 'y'])
    expect(joinNote(note)).toBe('a\r\nx\r\ny\r\nc')
  })

  it('keeps the ending after the last replaced line', () => {
    expect(joinNote(replaceLines(splitNote('a\nb\r\nc'), 0, 2, ['x', 'y']))).toBe('x\ny\r\nc')
    expect(joinNote(replaceLines(splitNote('a\nb'), 1, 2, ['x', 'y']))).toBe('a\nx\ny')
  })

  it('uses a newline when the note has no ending', () => {
    expect(joinNote(replaceLines(splitNote('a'), 0, 1, ['x', 'y']))).toBe('x\ny')
  })

  it('throws when there is nothing to replace or to write', () => {
    expect(() => replaceLines(splitNote('a'), 0, 0, ['x'])).toThrow('Cannot replace')
    expect(() => replaceLines(splitNote('a'), 0, 1, [])).toThrow('Cannot replace')
  })
})

describe('classifyLines', () => {
  it('ignores closed frontmatter', () => {
    expect(kinds('---', 'a: 1', '---', 'b')).toEqual(['ignored', 'ignored', 'ignored', 'other'])
    expect(kinds('---', '...', 'b')).toEqual(['ignored', 'ignored', 'other'])
  })

  it('does not treat an unclosed --- as frontmatter', () => {
    expect(kinds('---', '- [ ] a')).toEqual(['other', 'task'])
  })

  it('does not treat a later --- as frontmatter', () => {
    expect(kinds('', '---', '- [ ] a', '---')).toEqual(['blank', 'other', 'task', 'other'])
  })

  it.each(['```', '```ts', '~~~', '~~~ `x`', '  ```'])('ignores code fenced with %j', (fence) => {
    const close = fence.includes('~') ? '~~~' : '```'
    expect(kinds(fence, '- [ ] a', close, 'b')).toEqual(['ignored', 'ignored', 'ignored', 'other'])
  })

  it('closes a fence only with the same character and at least the same length', () => {
    expect(kinds('````', '```', '~~~~', '```` x', '`````', 'b')).toEqual([
      ...Array<LineKind>(5).fill('ignored'),
      'other',
    ])
  })

  it('ignores everything after an unclosed fence', () => {
    expect(kinds('```', '', '- [ ] a')).toEqual(['ignored', 'ignored', 'ignored'])
  })

  it.each([
    ['- ```js', '  ```'],
    ['1. ~~~', '   ~~~'],
    ['  * ````', '    ````'],
  ])('closes a fence opened on the list item line %j', (open, close) => {
    expect(kinds(open, '- [ ] a', close, '- [ ] b')).toEqual([
      'ignored',
      'ignored',
      'ignored',
      'task',
    ])
  })

  it('does not treat inline code as a fence', () => {
    expect(kinds('```code```', '- ```code```', '- [ ] a')).toEqual(['other', 'list-item', 'task'])
  })

  it('recognizes headings', () => {
    expect(kinds('# a', '   ###### a', '#', '#a', '####### a', '    # a')).toEqual([
      'heading',
      'heading',
      'heading',
      'other',
      'other',
      'indented',
    ])
  })

  it('treats only spaces and tabs as blank', () => {
    expect(kinds('', ' \t', '\u3000', '  \u3000')).toEqual(['blank', 'blank', 'other', 'indented'])
  })

  it.each([' ', 'x', 'X', '-', '/', '?', '✅'])('recognizes a task with state %j', (state) => {
    expect(classifyLines([`- [${state}] a`])).toMatchObject([{ kind: 'task', state, rest: 'a' }])
  })

  it('does not treat other brackets as a checkbox', () => {
    expect(kinds('- [] a', '- [ab] a', '- [x]a', '- a')).toEqual(
      Array<LineKind>(4).fill('list-item'),
    )
  })

  it.each(['-', '*', '+', '1.', '12)'])('recognizes the marker %s', (marker) => {
    expect(classifyLines([`\t${marker}  [ ] a`])).toEqual([
      { kind: 'task', indent: '\t', marker, markerSpace: '  ', state: ' ', rest: 'a' },
    ])
  })

  it('recognizes list items without text', () => {
    expect(kinds('-', '- [ ]', '1.', '-a')).toEqual(['list-item', 'task', 'list-item', 'other'])
  })

  it('keeps lines with U+2028 as list lines', () => {
    expect(kinds('- [ ] a\u2028b', '- a\u2028b', '  a\u2028b')).toEqual([
      'task',
      'list-item',
      'indented',
    ])
  })
})

describe('indentWidth', () => {
  it('advances a tab to the next multiple of 4', () => {
    expect(['', '  ', '\t', '  \t', '\t '].map(indentWidth)).toEqual([0, 2, 4, 4, 5])
  })
})

describe('lineDepths', () => {
  it('counts the list items a line is nested under', () => {
    const list = classifyLines(['- a', '    - b', '      text', '  - c', '  text', '- d'])
    expect(lineDepths(list)).toEqual([0, 1, 2, 1, 1, 0])
  })
})
