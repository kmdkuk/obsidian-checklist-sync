import { type Plugin, type TAbstractFile, TFile, type Vault } from 'obsidian'
import type { ChecklistIndex } from './checklist_index.js'
import { IndexUpdater, type NoteFile, type NoteSource } from './index_updater.js'

/**
 * Index the vault once the layout is ready, and keep the index up to date. `onBuilt` runs once,
 * after every note was read, unless the plugin was unloaded before that.
 */
export function registerChecklistIndex(
  plugin: Plugin,
  index: ChecklistIndex,
  onBuilt: () => void = () => undefined,
): void {
  // Obsidian does not cancel `onLayoutReady` callbacks when a plugin unloads, and events
  // registered after that would never be released.
  let unloaded = false
  plugin.register(() => {
    unloaded = true
  })
  // Obsidian fires `create` for every file while it loads the vault, so events registered earlier
  // would read every file twice.
  plugin.app.workspace.onLayoutReady(() => {
    if (unloaded) {
      return
    }
    const { vault } = plugin.app
    const updater = new IndexUpdater(vaultNotes(vault), index)
    const changed = (file: TAbstractFile): void => {
      if (isNote(file)) {
        void updater.noteChanged(toNoteFile(file))
      }
    }
    plugin.registerEvent(vault.on('create', changed))
    plugin.registerEvent(vault.on('modify', changed))
    plugin.registerEvent(
      vault.on('delete', (file) => {
        if (isNote(file)) {
          updater.noteDeleted(file.path)
        }
      }),
    )
    // A folder rename fires one rename per file, so folders need no handling.
    plugin.registerEvent(
      vault.on('rename', (file, oldPath) => {
        if (isNote(file)) {
          void updater.noteRenamed(toNoteFile(file), oldPath)
        } else {
          // A note renamed to another extension is no longer a note.
          updater.noteDeleted(oldPath)
        }
      }),
    )
    const build = async (): Promise<void> => {
      try {
        await updater.build()
        if (!unloaded) {
          onBuilt()
        }
      } catch (error) {
        console.error('Failed to build the checklist index', error)
      }
    }
    void build()
  })
}

function vaultNotes(vault: Vault): NoteSource {
  return {
    listNotes: () => vault.getMarkdownFiles().map(toNoteFile),
    read: async ({ path }) => {
      // Not getFileByPath: it needs Obsidian 1.5.7, above minAppVersion.
      const file = vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) {
        throw new Error(`Note not found: ${path}`)
      }
      return vault.cachedRead(file)
    },
  }
}

function toNoteFile(file: TFile): NoteFile {
  return { path: file.path, mtime: file.stat.mtime }
}

/** True for a Markdown file. */
export function isNote(file: TAbstractFile): file is TFile {
  return file instanceof TFile && file.extension === 'md'
}
