import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { savePathError } from './run.ts'

describe('savePathError', () => {
  test.each([
    { name: 'a trailing separator', path: `${join(tmpdir(), 'bench-missing')}/` },
    { name: 'an existing directory', path: tmpdir() },
  ])('rejects $name', ({ path }) => {
    expect(savePathError(path)).toContain(path)
  })

  test('accepts a file that does not exist yet', () => {
    expect(savePathError(join(tmpdir(), 'bench-missing', 'a.json'))).toBeUndefined()
  })
})
