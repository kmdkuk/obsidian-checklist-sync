import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, settingsFromData } from './settings.js'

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
})
