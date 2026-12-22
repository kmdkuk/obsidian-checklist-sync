import { editorLivePreviewField, Plugin } from 'obsidian'
import { ChecklistIndex } from './checklist_index.js'
import { enterBeforeId } from './enter_before_id.js'
import { registerMakeSyncedCommand } from './make_synced_command.js'
import { markerHiding } from './marker_hiding.js'
import { PluginData } from './plugin_data.js'
import { type ChecklistSyncSettings, savedBase, settingsFromData } from './settings.js'
import { registerStateSync } from './state_sync_obsidian.js'
import { baseFromData } from './sync_base.js'
import { registerUnsyncCommand } from './unsync_command.js'
import { registerChecklistIndex } from './vault_index.js'

export default class ChecklistSyncPlugin extends Plugin {
  override settings: ChecklistSyncSettings = {}
  readonly checklistIndex = new ChecklistIndex()
  private pluginData: PluginData | undefined

  override async onload(): Promise<void> {
    const saved: unknown = await this.loadData()
    this.settings = settingsFromData(saved)
    const initialBase = baseFromData(savedBase(saved))
    const pluginData = new PluginData(
      initialBase,
      () => this.settings,
      (data) => this.saveData(data),
    )
    this.pluginData = pluginData
    this.register(() => pluginData.close())

    this.registerEditorExtension(
      markerHiding((state) => state.field(editorLivePreviewField, false) ?? false),
    )
    this.registerEditorExtension(enterBeforeId)
    const startSync = registerStateSync(this, this.checklistIndex, {
      initialBase,
      saveBase: (base) => pluginData.setBase(base),
    })
    registerChecklistIndex(this, this.checklistIndex, startSync)
    registerMakeSyncedCommand(this, this.checklistIndex)
    registerUnsyncCommand(this)
  }

  async saveSettings(): Promise<void> {
    await this.pluginData?.saveAll()
  }
}
