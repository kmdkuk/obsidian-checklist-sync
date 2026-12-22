import { type ChecklistSyncSettings, SYNC_BASE_KEY } from './settings.js'
import { baseToData, type SyncBase } from './sync_base.js'

/** How long to wait after a change of the base before saving it, in ms. */
export const SAVE_DELAY_MS = 2000

/**
 * Writes settings and sync base to data.json, which holds both. Saves run one at a time, and
 * changes of the base are collected before a save.
 */
export class PluginData {
  private base: SyncBase
  private isDirty = false
  private isClosed = false
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Settles when every started save is done; never rejects. */
  private saving: Promise<unknown> = Promise.resolve()

  private readonly save: (data: unknown) => Promise<void>
  private readonly settings: () => ChecklistSyncSettings

  constructor(
    base: SyncBase,
    settings: () => ChecklistSyncSettings,
    save: (data: unknown) => Promise<void>,
  ) {
    this.base = base
    this.settings = settings
    this.save = save
  }

  /** The base changed: save it soon. */
  setBase(base: SyncBase): void {
    // After an unload another instance of the plugin may own the file.
    if (this.isClosed) {
      return
    }
    this.base = base
    this.isDirty = true
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY_MS)
  }

  /** Save settings and base now. */
  async saveAll(): Promise<void> {
    clearTimeout(this.timer)
    const previous = this.saving
    const run = async (): Promise<void> => {
      await previous
      this.isDirty = false
      try {
        await this.save({ ...this.settings(), [SYNC_BASE_KEY]: baseToData(this.base) })
      } catch (error) {
        this.isDirty = true
        throw error
      }
    }
    const current = run()
    // The caller gets the error; the next save must still run.
    this.saving = current.catch(() => undefined)
    return current
  }

  /** The plugin unloads: save a base that is not saved yet, and accept no more changes. */
  close(): void {
    this.isClosed = true
    clearTimeout(this.timer)
    void this.flush()
  }

  private async flush(): Promise<void> {
    if (!this.isDirty) {
      return
    }
    try {
      await this.saveAll()
    } catch (error) {
      console.error('Failed to save the checklist sync data', error)
    }
  }
}
