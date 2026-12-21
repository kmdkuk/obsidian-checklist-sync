import { editorLivePreviewField, Plugin } from 'obsidian'
import { markerHiding } from './marker_hiding.js'
import { type ChecklistSyncSettings, settingsFromData } from './settings.js'

export default class ChecklistSyncPlugin extends Plugin {
  override settings: ChecklistSyncSettings = {}

  override async onload(): Promise<void> {
    await this.loadSettings()
    this.registerEditorExtension(
      markerHiding((state) => state.field(editorLivePreviewField, false) ?? false),
    )
  }

  async loadSettings(): Promise<void> {
    this.settings = settingsFromData(await this.loadData())
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings)
  }
}
