import { describe, expect, it } from 'vitest'
import { addVersion, formatVersions } from './update_versions.js'

describe('addVersion', () => {
  it('appends a new version after the existing ones', () => {
    const result = addVersion({ '0.0.0': '1.0.0' }, '0.0.1', '1.0.0')

    expect(Object.entries(result)).toEqual([
      ['0.0.0', '1.0.0'],
      ['0.0.1', '1.0.0'],
    ])
  })

  it('overwrites the minAppVersion of an existing version', () => {
    expect(addVersion({ '0.0.0': '1.0.0' }, '0.0.0', '1.2.0')).toEqual({ '0.0.0': '1.2.0' })
  })

  it('does not mutate the input', () => {
    const versions = { '0.0.0': '1.0.0' }

    addVersion(versions, '0.0.1', '1.0.0')

    expect(versions).toEqual({ '0.0.0': '1.0.0' })
  })
})

describe('formatVersions', () => {
  it('returns indented JSON with a trailing newline', () => {
    expect(formatVersions({ '0.0.0': '1.0.0', '0.0.1': '1.0.0' })).toBe(
      '{\n  "0.0.0": "1.0.0",\n  "0.0.1": "1.0.0"\n}\n',
    )
  })
})
