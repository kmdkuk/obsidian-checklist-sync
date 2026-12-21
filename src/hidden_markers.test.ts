import { describe, expect, it } from 'vitest'
import { findMarkers, type Marker, markersToHide } from './hidden_markers.js'

function note(...lines: string[]): string {
  return lines.join('\n')
}

function itemId(line: number, from: number, to: number): Marker {
  return { kind: 'item-id', line, from, to }
}

function checklistId(line: number): Marker {
  return { kind: 'checklist-id', line }
}

describe('findMarkers', () => {
  it('finds the item IDs and the checklist ID line with their columns', () => {
    const markdown = note(
      '- [ ] Passport ^ci-p3x7ka',
      '- [x] Charger ^ci-x9a0de',
      '',
      '^ck-k7f2m9qa',
    )

    expect(findMarkers(markdown)).toEqual([itemId(0, 15, 25), itemId(1, 14, 24), checklistId(3)])
  })

  it('finds the ID of a task with empty text without the space before it', () => {
    expect(findMarkers('- [ ] ^ci-p3x7ka')).toEqual([itemId(0, 6, 16)])
  })

  it('yields no item marker for a task without an ID', () => {
    const markdown = note('- [ ] Passport', '', '^ck-k7f2m9qa')

    expect(findMarkers(markdown)).toEqual([checklistId(2)])
  })

  it('yields one marker per line for an ID repeated inside one copy', () => {
    const markdown = note('- [ ] A ^ci-p3x7ka', '- [ ] A ^ci-p3x7ka', '', '^ck-k7f2m9qa')

    expect(findMarkers(markdown)).toEqual([itemId(0, 8, 18), itemId(1, 8, 18), checklistId(3)])
  })

  it('ignores markers inside frontmatter', () => {
    const markdown = note('---', '- [ ] A ^ci-p3x7ka', '^ck-k7f2m9qa', '---')

    expect(findMarkers(markdown)).toEqual([])
  })

  it('ignores markers inside a fenced code block', () => {
    const markdown = note('```', '- [ ] A ^ci-p3x7ka', '', '^ck-k7f2m9qa', '```')

    expect(findMarkers(markdown)).toEqual([])
  })

  it.each(['  ^ck-k7f2m9qa  ', '\t^ck-k7f2m9qa\t'])(
    'finds a checklist ID line with surrounding whitespace: %j',
    (idLine) => {
      expect(findMarkers(note('- [ ] A', '', idLine))).toEqual([checklistId(2)])
    },
  )

  it('finds a mirror outside any checklist', () => {
    expect(findMarkers(note('# H', '- [ ] A ^ci-p3x7ka'))).toEqual([itemId(1, 8, 18)])
  })

  it('leaves trailing whitespace out of the item ID range', () => {
    expect(findMarkers('- [ ] A ^ci-p3x7ka  \t')).toEqual([itemId(0, 8, 18)])
  })

  it('ignores a user block ID', () => {
    expect(findMarkers(note('- [ ] A ^myblock', '- [ ] B ^ci-p3x7ka'))).toEqual([itemId(1, 8, 18)])
  })

  it('yields no markers for a copy disabled by a broken item ID', () => {
    const markdown = note('- [ ] A ^ci-ab_c', '- [ ] B ^ci-p3x7ka', '', '^ck-k7f2m9qa')

    expect(findMarkers(markdown)).toEqual([])
  })

  it('ignores a checklist ID line that does not follow a list', () => {
    expect(findMarkers(note('text', '', '^ck-k7f2m9qa'))).toEqual([])
  })

  it('returns no markers for an empty note', () => {
    expect(findMarkers('')).toEqual([])
  })
})

describe('markersToHide', () => {
  const markers = [itemId(0, 8, 18), itemId(1, 8, 18), checklistId(3)]

  it('drops the markers on cursor lines and keeps the others', () => {
    expect(markersToHide(markers, new Set([0]))).toEqual([itemId(1, 8, 18), checklistId(3)])
  })

  it('drops a checklist ID marker on the cursor line', () => {
    expect(markersToHide(markers, new Set([3]))).toEqual([itemId(0, 8, 18), itemId(1, 8, 18)])
  })
})
