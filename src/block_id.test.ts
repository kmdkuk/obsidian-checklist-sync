import { describe, expect, it } from 'vitest'
import { isChecklistId, isItemId, newChecklistId, newItemId, type RandomBytes } from './block_id.js'

/** Returns the given chunks one by one and checks that each has the requested length. */
function fixedBytes(...chunks: number[][]): RandomBytes {
  const remaining = [...chunks]
  return (length) => {
    const chunk = remaining.shift()
    expect(chunk).toHaveLength(length)
    return Uint8Array.from(chunk ?? [])
  }
}

describe('newChecklistId', () => {
  it('returns ck- and 8 lowercase letters or digits', () => {
    expect(newChecklistId(new Set())).toMatch(/^ck-[a-z0-9]{8}$/)
  })

  it('maps bytes to 0-9a-z', () => {
    const randomBytes = fixedBytes([0, 9, 10, 35, 36, 71, 72, 251])
    expect(newChecklistId(new Set(), randomBytes)).toBe('ck-09az0z0z')
  })
})

describe('newItemId', () => {
  it('returns ci- and 6 lowercase letters or digits', () => {
    expect(newItemId(new Set())).toMatch(/^ci-[a-z0-9]{6}$/)
  })

  it('skips an ID to avoid', () => {
    const randomBytes = fixedBytes([0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1])
    expect(newItemId(new Set(['ci-000000']), randomBytes)).toBe('ci-111111')
  })

  it('drops bytes that would make some characters more likely', () => {
    const randomBytes = fixedBytes([255, 1, 252, 2, 253, 3], [254, 4, 5], [6])
    expect(newItemId(new Set(), randomBytes)).toBe('ci-123456')
  })

  it('throws when every try gives an ID to avoid', () => {
    expect(() => newItemId(new Set(['ci-000000']), (length) => new Uint8Array(length))).toThrow(
      'Could not generate a unique ID after 100 tries',
    )
  })
})

describe('isChecklistId', () => {
  it('accepts letters, digits and hyphens after ck-', () => {
    expect(isChecklistId('ck-K7f-2')).toBe(true)
  })

  it.each(['ck-', 'ck-a_b', 'ci-abc', 'todo', 'ck-a\n'])('rejects %j', (id) => {
    expect(isChecklistId(id)).toBe(false)
  })
})

describe('isItemId', () => {
  it('accepts letters, digits and hyphens after ci-', () => {
    expect(isItemId('ci-K7f-2')).toBe(true)
  })

  it.each(['ci-', 'ci-a_b', 'ck-abc', 'todo'])('rejects %j', (id) => {
    expect(isItemId(id)).toBe(false)
  })
})
