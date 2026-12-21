/**
 * Plugin settings stored in data.json. No settings yet: later issues add named fields.
 * Unknown keys are kept so that data written by a newer version survives a save.
 */
export type ChecklistSyncSettings = Record<string, unknown>

export const DEFAULT_SETTINGS: Readonly<ChecklistSyncSettings> = {}

/** Settings from saved data: defaults for anything missing; ignores data that is not an object. */
export function settingsFromData(data: unknown): ChecklistSyncSettings {
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    return { ...DEFAULT_SETTINGS, ...data }
  }
  return { ...DEFAULT_SETTINGS }
}
