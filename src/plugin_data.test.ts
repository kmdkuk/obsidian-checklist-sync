import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginData, SAVE_DELAY_MS } from './plugin_data.js'
import { baseToData, EMPTY_BASE, type SyncBase, withItems } from './sync_base.js'

const BASE: SyncBase = withItems(
  EMPTY_BASE,
  new Map([['ci-a', { state: 'x', text: 'Passport', lines: [] }]]),
)

function setup(save = vi.fn<(data: unknown) => Promise<void>>().mockResolvedValue()): {
  data: PluginData
  save: typeof save
} {
  return { data: new PluginData(EMPTY_BASE, () => ({ foo: 1 }), save), save }
}

describe('PluginData', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('saves settings and base once after several changes', async () => {
    const { data, save } = setup()
    data.setBase(EMPTY_BASE)
    data.setBase(BASE)
    expect(save).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    expect(save.mock.calls).toEqual([[{ foo: 1, syncBase: baseToData(BASE) }]])
  })

  it('does not save the base again after saveAll', async () => {
    const { data, save } = setup()
    data.setBase(BASE)
    await data.saveAll()
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    expect(save).toHaveBeenCalledOnce()
  })

  it('saves an unsaved base on close and ignores later changes', async () => {
    const { data, save } = setup()
    data.setBase(BASE)
    data.close()
    data.setBase(EMPTY_BASE)
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    expect(save.mock.calls).toEqual([[{ foo: 1, syncBase: baseToData(BASE) }]])
  })

  it('saves nothing on close if nothing changed', async () => {
    const { data, save } = setup()
    data.close()
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    expect(save).not.toHaveBeenCalled()
  })

  it('runs one save at a time', async () => {
    const first = Promise.withResolvers<void>()
    const { data, save } = setup()
    save.mockReturnValueOnce(first.promise)
    const saves = [data.saveAll(), data.saveAll()]
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledOnce()

    first.resolve()
    await Promise.all(saves)

    expect(save).toHaveBeenCalledTimes(2)
  })

  it('reports a failed save and still runs the next one', async () => {
    const { data, save } = setup()
    save.mockRejectedValueOnce(new Error('disk full'))

    await expect(data.saveAll()).rejects.toThrow('disk full')
    await data.saveAll()

    expect(save).toHaveBeenCalledTimes(2)
  })
})
