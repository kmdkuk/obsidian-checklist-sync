import { describe, expect, it } from 'vitest'
import { type BodyLine, type ItemContent, parseNote } from './checklist_parser.js'
import {
  checklistOf,
  contentAt,
  type ItemBody,
  MIRROR,
  type Place,
  sameBody,
  structureOf,
} from './content_equality.js'
import { seededRandom } from './random_fixture.js'

function bullet(depth: number): BodyLine {
  return { kind: 'bullet', depth, text: 'note' }
}

function item(id: string, depth: number, ...lines: readonly BodyLine[]) {
  return { id, depth, lines }
}

const CONTENT: ItemContent = {
  state: ' ',
  text: 'A',
  lines: [bullet(1), bullet(0), bullet(-1), { ...bullet(-1), kind: 'text' }],
}

function depthsAt(place: Place): readonly number[] {
  return contentAt(CONTENT, place).lines.map(({ depth }) => depth)
}

function withText(depth: number, text: string): ItemBody {
  return { text: 'A', lines: [{ kind: 'text', depth, text }] }
}

/** The structure of a list as `'ci-a:0 ci-b:1'`. */
function structureIn(list: string): string {
  const [copy] = parseNote(`${list}\n\n^ck-a`).checklists
  return (copy ? checklistOf(copy).items : []).map(({ id, depth }) => `${id}:${depth}`).join(' ')
}

describe('contentAt', () => {
  it('nests every line of a mirror', () => {
    expect(depthsAt(MIRROR)).toEqual([1, 1, 1, 1])
  })

  it('limits the lines of an item to the top of the list', () => {
    expect(depthsAt({ kind: 'item', depth: 0 })).toEqual([1, 0, 0, 1])
    expect(depthsAt({ kind: 'item', depth: 2 })).toEqual([1, 0, -1, -1])
  })
})

describe('sameBody', () => {
  it('compares the depth of lines', () => {
    expect(sameBody(withText(1, 'more'), withText(2, 'more'))).toBe(false)
  })

  it('ignores the depth of a line that would be a heading without its indent', () => {
    expect(sameBody(withText(1, '# more'), withText(2, '# more'))).toBe(true)
  })
})

describe('structureOf', () => {
  it('keeps the depths of a list where every task has an ID', () => {
    expect(
      structureIn('- intro\n  - [ ] A ^ci-a\n    - x\n      - [ ] B ^ci-b\n- [ ] C ^ci-c'),
    ).toBe('ci-a:1 ci-b:3 ci-c:0')
  })

  it('keeps siblings under an item without an ID as siblings', () => {
    expect(structureIn('- [ ] new\n  - [ ] A ^ci-a\n  - [ ] B ^ci-b\n    - [ ] C ^ci-c')).toBe(
      'ci-a:0 ci-b:0 ci-c:1',
    )
  })

  it('leaves out mirrors in the list', () => {
    expect(structureIn('- [ ] A ^ci-a\n  - [ ] A ^ci-a\n    - [ ] B ^ci-b')).toBe('ci-a:0 ci-b:1')
  })

  it('keeps siblings when the preamble above them is gone', () => {
    expect(structureOf([], [item('a', 1), item('b', 1), item('c', 2)])).toEqual([
      { id: 'a', depth: 0 },
      { id: 'b', depth: 0 },
      { id: 'c', depth: 1 },
    ])
  })

  it('moves an item up when the lines it was nested under are gone or not nested', () => {
    expect(structureOf([], [item('a', 0), item('b', 2)])[1]?.depth).toBe(1)
    expect(structureOf([], [item('a', 0), item('b', 1, bullet(-1)), item('c', 2)])[2]?.depth).toBe(
      1,
    )
  })

  it('changes nothing when it runs again, and never skips a level', () => {
    const random = seededRandom(1)
    for (let run = 0; run < 3000; run++) {
      const items = Array.from({ length: 6 }, (_, i) =>
        item(
          `${i}`,
          random.below(4),
          ...(random.below(3) === 0 ? [bullet(random.below(4) - 2)] : []),
        ),
      )
      const once = structureOf([], items)
      const placed = items.map(({ id, lines }, i) => item(id, once[i]?.depth ?? 0, ...lines))

      expect(structureOf([], placed)).toEqual(once)
    }
  })
})
