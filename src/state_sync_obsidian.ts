import type { EditorState } from '@codemirror/state'
import {
  editorInfoField,
  MarkdownView,
  Notice,
  type Plugin,
  type TAbstractFile,
  TFile,
  type Vault,
} from 'obsidian'
import { type ChecklistIndex, compareCodePoints } from './checklist_index.js'
import type { EditorNote } from './editor_entry.js'
import { OpenEditors } from './open_editors.js'
import type { NoteSnapshot } from './read_note.js'
import { StateSync, type SyncIo } from './state_sync.js'
import { applyStateEdits } from './state_writer.js'
import type { SyncBase } from './sync_base.js'
import { isNote } from './vault_index.js'

/** How long to wait after the last change to a note before syncing it, in ms. */
export const SYNC_DELAY_MS = 1000

/** Where the base comes from and goes to. */
export interface BaseStore {
  readonly initialBase: SyncBase
  readonly saveBase: (base: SyncBase) => void
}

/**
 * Sync check states between notes. Returns the function that starts it: call it once the index is
 * built. Changes made before that are found by the sync of the whole vault it begins with.
 */
export function registerStateSync(
  plugin: Plugin,
  index: ChecklistIndex,
  { initialBase, saveBase }: BaseStore,
): () => void {
  const { vault } = plugin.app
  const delays = new PathDelays()
  plugin.register(() => delays.close())
  let isStarted = false
  const schedule = (path: string): void => {
    if (isStarted) {
      delays.restart(path, () => void sync.noteChanged(path))
    }
  }
  const editors = new OpenEditors(editorNote, schedule)
  const sync = new StateSync(obsidianIo(vault, index, editors, saveBase), initialBase)
  plugin.registerEditorExtension(editors.extension)

  const noteMoved = (path: string, newPath?: string): void => {
    delays.cancel(path)
    editors.noteMoved(path, newPath)
    sync.noteMoved(path, newPath)
  }
  const changed = (file: TAbstractFile): void => {
    if (isNote(file)) {
      schedule(file.path)
    }
  }
  return () => {
    // Queued before any change event can queue a sync of its own.
    void sync.syncAll()
    isStarted = true
    // Reading view and changes from outside Obsidian only show up here. Our own writes do too, and
    // find nothing to sync.
    plugin.registerEvent(vault.on('create', changed))
    plugin.registerEvent(vault.on('modify', changed))
    plugin.registerEvent(vault.on('delete', (file) => noteMoved(file.path)))
    plugin.registerEvent(
      vault.on('rename', (file, oldPath) => {
        // A note renamed to another extension is no longer a note.
        noteMoved(oldPath, isNote(file) ? file.path : undefined)
        if (isNote(file)) {
          // A sync that was waiting under the old path must not be lost.
          schedule(file.path)
        }
      }),
    )
  }
}

/** One restartable timer per note. */
class PathDelays {
  private readonly timers = new Map<string, number>()
  private isClosed = false

  restart(path: string, callback: () => void): void {
    this.cancel(path)
    if (this.isClosed) {
      return
    }
    const timer = window.setTimeout(() => {
      this.timers.delete(path)
      callback()
    }, SYNC_DELAY_MS)
    this.timers.set(path, timer)
  }

  cancel(path: string): void {
    window.clearTimeout(this.timers.get(path))
    this.timers.delete(path)
  }

  close(): void {
    this.isClosed = true
    for (const path of Array.from(this.timers.keys())) {
      this.cancel(path)
    }
  }
}

function obsidianIo(
  vault: Vault,
  index: ChecklistIndex,
  editors: OpenEditors,
  saveBase: (base: SyncBase) => void,
): SyncIo {
  return {
    usedIds: () => index.usedIds(),
    pathsWith: (ids) =>
      Array.from(new Set([...index.pathsWith(ids), ...editors.pathsWith(ids)])).sort(
        compareCodePoints,
      ),
    read: async (path) => {
      const file = fileAt(vault, path)
      return file && (editorSnapshot(file, editors) ?? fileSnapshot(vault, file))
    },
    write: async (path, edit) => {
      if (editors.write(path, edit)) {
        return
      }
      const file = fileAt(vault, path)
      if (!file) {
        throw new Error(`Note not found: ${path}`)
      }
      await vault.process(file, (text) => applyStateEdits(text, edit(text)))
    },
    notice: (message) => {
      new Notice(message)
    },
    saveBase,
  }
}

function editorSnapshot(file: TFile, editors: OpenEditors): NoteSnapshot | undefined {
  const open = editors.read(file.path)
  if (!open) {
    return undefined
  }
  const { text, lineTimes } = open
  // Saving the note also moves its mtime, but the lines without a time are older than the edits.
  const mtime = Array.from(lineTimes.values()).reduce(
    (oldest, time) => Math.min(oldest, time - 1),
    file.stat.mtime,
  )
  return { path: file.path, text, mtime, lineTimes }
}

async function fileSnapshot(vault: Vault, file: TFile): Promise<NoteSnapshot> {
  return { path: file.path, text: await vault.read(file), mtime: file.stat.mtime }
}

function fileAt(vault: Vault, path: string): TFile | undefined {
  // Not getFileByPath: it needs Obsidian 1.5.7, above minAppVersion.
  const file = vault.getAbstractFileByPath(path)
  return file instanceof TFile ? file : undefined
}

function editorNote(state: EditorState): EditorNote | undefined {
  const info = state.field(editorInfoField, false)
  return info?.file
    ? {
        path: info.file.path,
        isEditing: info instanceof MarkdownView && info.getMode() === 'source',
      }
    : undefined
}
