import { editorLivePreviewField, Plugin } from 'obsidian'
import { ChecklistIndex } from './checklist_index.js'
import { registerMakeSyncedCommand } from './make_synced_command.js'
import { markerHiding } from './marker_hiding.js'
import { type ChecklistSyncSettings, settingsFromData } from './settings.js'
import { registerChecklistIndex } from './vault_index.js'

export default class ChecklistSyncPlugin extends Plugin {
  override settings: ChecklistSyncSettings = {}
  readonly checklistIndex = new ChecklistIndex()

  override async onload(): Promise<void> {
    await this.loadSettings()
    this.registerEditorExtension(
      markerHiding((state) => state.field(editorLivePreviewField, false) ?? false),
    )
    registerChecklistIndex(this, this.checklistIndex)
    registerMakeSyncedCommand(this, this.checklistIndex)
  }

  async loadSettings(): Promise<void> {
    this.settings = settingsFromData(await this.loadData())
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings)
  }
}
