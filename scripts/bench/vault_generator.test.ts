import { describe, expect, test } from 'vitest'
import { blockIdsIn } from '../../src/checklist_index.js'
import { parseNote } from '../../src/checklist_parser.js'
import { generateNotes } from './vault_generator.ts'

const PARAMS = { notes: 200, checklists: 4, copies: 3 }
const notes = generateNotes(PARAMS)
const parsed = notes.map(({ text }) => parseNote(text))
const copies = parsed.flatMap(({ checklists }) => checklists)
const mirrors = parsed.flatMap((note) => note.mirrors)
// Without the place in the note, which differs between copies.
const contents = copies.map(({ id, preamble, items }) => ({
  id,
  text: JSON.stringify({
    preamble,
    items: items.map((item) => [item.id, item.depth, item.state, item.text, item.lines]),
  }),
}))

describe('generateNotes', () => {
  test('gives the same notes for the same parameters', () => {
    expect(generateNotes(PARAMS)).toStrictEqual(notes)
  })

  test('gives as many notes and copies as asked for, at most one copy per note', () => {
    expect(notes).toHaveLength(PARAMS.notes)
    expect(new Set(notes.map(({ path }) => path)).size).toBe(PARAMS.notes)
    expect(copies).toHaveLength(PARAMS.checklists * PARAMS.copies)
    expect(Math.max(...parsed.map(({ checklists }) => checklists.length))).toBe(1)
  })

  test('has no broken markers', () => {
    expect(parsed.flatMap(({ diagnostics }) => diagnostics)).toStrictEqual([])
  })

  test('makes the copies of a checklist equal', () => {
    const groups = Map.groupBy(contents, ({ id }) => id)

    expect(groups.size).toBe(PARAMS.checklists)
    for (const group of groups.values()) {
      expect(group).toHaveLength(PARAMS.copies)
      expect(new Set(group.map(({ text }) => text)).size).toBe(1)
    }
  })

  test('mirrors the first item of each checklist once, as the copies have it', () => {
    const firstItems = new Map(copies.map(({ id, items }) => [id, items[0]]))

    expect(mirrors).toHaveLength(PARAMS.checklists)
    for (const item of firstItems.values()) {
      const [mirror, ...others] = mirrors.filter(({ id }) => id === item?.id)
      expect(others).toStrictEqual([])
      expect([mirror?.state, mirror?.text, mirror?.lines]).toStrictEqual([
        item?.state,
        item?.text,
        [],
      ])
      expect(item?.lines).toStrictEqual([])
    }
  })

  test('uses each ID for one checklist or item only', () => {
    const byChecklist = new Map(copies.map(({ id, items }) => [id, items.map((item) => item.id)]))
    const itemIds = Array.from(byChecklist.values()).flat()

    expect(itemIds).not.toContain(undefined)
    expect(new Set(itemIds).size).toBe(itemIds.length)
  })

  test('has notes of every kind', () => {
    const texts = notes.map(({ text }) => text)
    const withoutIds = texts.filter((text) => blockIdsIn(text).size === 0)
    const special = PARAMS.checklists * (PARAMS.copies + 1)

    expect(withoutIds).toHaveLength(PARAMS.notes - special)
    expect(withoutIds.filter((text) => text.includes('- ['))).toHaveLength(
      Math.floor((PARAMS.notes - special) / 4),
    )
  })
})
