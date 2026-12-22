import { describe, expect, it } from 'vitest'
import { structureOf } from './content_equality.js'
import { type SeededRandom, seededRandom } from './random_fixture.js'
import { type CopyStructure, mergeStructures, withoutItems } from './structure_merge.js'
import type { BaseItem } from './sync_base.js'

/** `'A B:1'` is A at depth 0 and B at depth 1. */
function parse(text: string): readonly BaseItem[] {
  return text
    .split(' ')
    .filter((part) => part !== '')
    .map((part) => {
      const [id = '', depth = '0'] = part.split(':')
      return { id, depth: Number(depth) }
    })
}

function format(structure: readonly BaseItem[]): string {
  return structure.map(({ id, depth }) => (depth === 0 ? id : `${id}:${depth}`)).join(' ')
}

function copy(own: string, structure: string, edited = ''): CopyStructure {
  return {
    own: parse(own),
    structure: parse(structure),
    editedIds: new Set(edited.split(' ').filter((id) => id !== '')),
  }
}

/** Merge copies, oldest first, as the engine does. */
function merge(current: string, ...copies: readonly CopyStructure[]): string {
  const merged = mergeStructures(parse(current), copies)
  return format(
    structureOf(
      [],
      merged.map((item) => ({ ...item, lines: [] })),
    ),
  )
}

/** Merge copies that were all in step with the base. */
function mergeAll(base: string, ...structures: readonly string[]): string {
  return merge(base, ...structures.map((structure) => copy(base, structure)))
}

describe('mergeStructures with changes in two copies', () => {
  it('keeps the items both added', () => {
    expect(mergeAll('A B', 'A X B', 'A B Y:1')).toBe('A X B Y:1')
  })

  it('keeps items added at the same place, the newest first', () => {
    expect(mergeAll('A', 'A X', 'A Y')).toBe('A Y X')
  })

  it('takes both an addition and a removal', () => {
    expect(mergeAll('A B', 'A', 'A B C')).toBe('A C')
  })

  it('takes moves of different items', () => {
    expect(mergeAll('A B C D', 'B A C D', 'A B D C')).toBe('B A D C')
  })

  it('takes the newest of two moves of one item', () => {
    expect(mergeAll('A B C', 'C A B', 'A B C:1')).toBe('A B C:1')
  })

  it('takes a reorder in one copy and a nesting in the other', () => {
    expect(mergeAll('A B C', 'B A C', 'A B C:1')).toBe('B C:1 A')
  })

  it('moves an item together with a child that another copy added', () => {
    expect(mergeAll('A B', 'A X:1 B', 'B A')).toBe('B A X:1')
  })
})

describe('mergeStructures with removed items', () => {
  it('keeps an item that another copy edited', () => {
    expect(merge('A B C', copy('A B C', 'A C'), copy('A B C', 'A B C', 'B'))).toBe('A B C')
    expect(merge('A B C', copy('A B C', 'A B C', 'B'), copy('A B C', 'A C'))).toBe('A B C')
  })

  it('removes an item that the same copy counts as edited', () => {
    expect(merge('A B', copy('A B', 'A', 'B'))).toBe('A')
  })

  it('keeps an edited child of a removed parent in its place', () => {
    expect(merge('P C:1 D', copy('P C:1 D', 'D'), copy('P C:1 D', 'P C:1 D', 'C'))).toBe('C D')
  })

  it('keeps a child that another copy moved under a removed parent', () => {
    expect(mergeAll('P C D', 'P C:1 D', 'C D')).toBe('C D')
    expect(mergeAll('A P C:1', 'A P C:1 X:1', 'A')).toBe('A X')
  })

  it('puts an item added under a removed parent at the level of the parent', () => {
    expect(mergeAll('A P B', 'A B', 'A P X:1 B')).toBe('A X B')
  })

  it('does not bring an item back that a copy only moved', () => {
    expect(merge('A', copy('A B', 'B A'))).toBe('A')
    expect(merge('A', copy('A B', 'A B:1'))).toBe('A')
  })

  it('brings an item back that a copy edited, at its place', () => {
    expect(merge('A C', copy('A B C', 'A B C', 'B'))).toBe('A B C')
    expect(merge('A C', copy('A B C', 'B A C', 'B'))).toBe('B A C')
  })

  it('keeps the current structure if every item was removed somewhere', () => {
    expect(mergeAll('A B', 'A', 'B')).toBe('A B')
  })
})

describe('mergeStructures with nesting both ways', () => {
  it('swaps the items if two copies nest them under each other', () => {
    expect(mergeAll('A B', 'B A:1', 'A B:1')).toBe('A B:1')
    expect(mergeAll('A B', 'A B:1', 'B A:1')).toBe('B A:1')
  })

  it('keeps the place of the outer item in a deeper cycle', () => {
    expect(mergeAll('X A B C Y', 'X A B:1 C:2 Y', 'X C A:1 B Y')).toBe('X C A:1 B Y')
  })
})

describe('mergeStructures with a copy that fell behind', () => {
  it('changes nothing if the copy did not change', () => {
    expect(merge('A C B', copy('A B D', 'A B D'))).toBe('A C B')
  })

  it('applies only what changed in the copy', () => {
    expect(merge('N A B C', copy('A B C', 'A C'))).toBe('N A C')
  })
})

describe('withoutItems', () => {
  it('gives the children the place of their parent', () => {
    const structure = parse('A X:1 C:2 D:3 E:1')

    expect(format(withoutItems(structure, new Set(['X', 'D'])))).toBe('A C:1 E:1')
  })

  it('returns the same structure if it has none of the items', () => {
    const structure = parse('A B:1')

    expect(withoutItems(structure, new Set(['X']))).toBe(structure)
  })
})

const IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

/** A valid structure of at least one item. `maxStep` above 1 leaves room for plain bullets. */
function randomStructure(random: SeededRandom, maxStep: number): readonly BaseItem[] {
  const left = [...IDS]
  let depth = -1
  return Array.from({ length: 1 + random.below(IDS.length) }, () => {
    const [id = ''] = left.splice(random.below(left.length), 1)
    depth = random.below(depth + 1 + maxStep)
    return { id, depth }
  })
}

describe('mergeStructures with random structures', () => {
  it.each([1, 2])('gives exactly the only changed copy, with steps of up to %i', (maxStep) => {
    const random = seededRandom(maxStep)
    for (let run = 0; run < 5000; run++) {
      const current = randomStructure(random, maxStep)
      const structure = randomStructure(random, maxStep)
      const unchanged = { own: current, structure: current, editedIds: new Set<string>() }
      const changed = { own: current, structure, editedIds: new Set<string>() }

      const merged = mergeStructures(current, [unchanged, changed])

      expect(format(merged), `run ${run}: ${format(current)} to ${format(structure)}`).toBe(
        format(structure),
      )
    }
  })

  it('keeps every item that no copy removed, once', () => {
    const random = seededRandom(3)
    for (let run = 0; run < 5000; run++) {
      const [current, a, b] = [1, 1, 1].map((step) => randomStructure(random, step))
      const copies = [a, b].map((structure = []) => ({
        own: current ?? [],
        structure,
        editedIds: new Set<string>(),
      }))
      const known = new Set(current?.map(({ id }) => id))
      const added = [...(a ?? []), ...(b ?? [])].filter(({ id }) => !known.has(id))
      const kept = Array.from(known).filter((id) =>
        copies.every(({ structure }) => structure.some((item) => item.id === id)),
      )
      const expected = Array.from(new Set([...kept, ...added.map(({ id }) => id)])).sort()

      const merged = mergeStructures(current ?? [], copies).map(({ id }) => id)

      const wanted = expected.length === 0 ? Array.from(known).sort() : expected
      expect([...merged].sort(), `run ${run}`).toEqual(wanted)
    }
  })
})
