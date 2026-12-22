import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, savedBase, settingsFromData } from './settings.js'

describe('settingsFromData', () => {
  it('returns a copy of the defaults for null', () => {
    const settings = settingsFromData(null)
    expect(settings).toEqual(DEFAULT_SETTINGS)
    expect(settings).not.toBe(DEFAULT_SETTINGS)
  })

  it('returns empty settings for undefined', () => {
    expect(settingsFromData(undefined)).toEqual({})
  })

  it('ignores data that is not an object', () => {
    expect(settingsFromData('x')).toEqual({})
    expect(settingsFromData([1])).toEqual({})
  })

  it('keeps unknown keys so data from a newer version is not lost on save', () => {
    expect(settingsFromData({ foo: 1 })).toEqual({ foo: 1 })
  })

  it('leaves out the sync base', () => {
    expect(settingsFromData({ foo: 1, syncBase: { items: {} } })).toStrictEqual({ foo: 1 })
  })
})

describe('savedBase', () => {
  it('returns the sync base as saved', () => {
    expect(savedBase({ foo: 1, syncBase: { items: {} } })).toEqual({ items: {} })
  })

  it('returns undefined if there is no saved data', () => {
    expect(savedBase(null)).toBeUndefined()
  })
})
