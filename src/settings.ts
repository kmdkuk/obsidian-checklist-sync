/**
 * Plugin settings stored in data.json. No settings yet: later issues add named fields.
 * Unknown keys are kept so that data written by a newer version survives a save.
 */
export type ChecklistSyncSettings = Record<string, unknown>

export const DEFAULT_SETTINGS: Readonly<ChecklistSyncSettings> = {}

/** Key in data.json that holds the sync base. It is not a setting. */
export const SYNC_BASE_KEY = 'syncBase'

/**
 * Settings from saved data: defaults for anything missing; ignores data that is not an object. The
 * sync base is left out, so that settings never carry a stale copy of it.
 */
export function settingsFromData(data: unknown): ChecklistSyncSettings {
  if (isObject(data)) {
    const settings: ChecklistSyncSettings = { ...DEFAULT_SETTINGS, ...data }
    delete settings[SYNC_BASE_KEY]
    return settings
  }
  return { ...DEFAULT_SETTINGS }
}

/** The unparsed sync base from saved data, undefined if there is none. */
export function savedBase(data: unknown): unknown {
  return isObject(data) ? data[SYNC_BASE_KEY] : undefined
}

function isObject(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data)
}
