// The vault the benchmarks sync: notes in memory with the plugin's own index, in place of
// Obsidian. `FakeIo` of the unit tests is not used, because it scans every note on each query.
import { ChecklistIndex } from '../../src/checklist_index.js'
import { IndexUpdater, type NoteFile, type NoteSource } from '../../src/index_updater.js'
import type { SyncIo } from '../../src/state_sync.js'
import { applyStateEdits } from '../../src/state_writer.js'

interface Note {
  readonly text: string
  readonly mtime: number
}

/** Stands in for Obsidian: keeps the index current and counts writes and notices. */
export class FakeVault {
  readonly index = new ChecklistIndex()
  readonly notices: string[] = []
  writeCount = 0
  readonly noteSource: NoteSource
  readonly syncIo: SyncIo
  private readonly notes: Map<string, Note>
  private readonly updater: IndexUpdater
  private lastMtime = 1

  constructor(texts: ReadonlyMap<string, string>) {
    this.notes = new Map(Array.from(texts, ([path, text]) => [path, { text, mtime: 1 }]))
    this.noteSource = {
      listNotes: () => Array.from(this.notes, ([path, { mtime }]) => ({ path, mtime })),
      read: (file: NoteFile) => Promise.resolve(this.note(file.path).text),
    }
    this.updater = new IndexUpdater(this.noteSource, this.index)
    this.syncIo = {
      usedIds: () => this.index.usedIds(),
      pathsWith: (ids) => this.index.pathsWith(ids),
      read: (path) => {
        const note = this.notes.get(path)
        return Promise.resolve(note && { path, ...note })
      },
      write: async (path, edit) => {
        const { text } = this.note(path)
        this.writeCount += 1
        await this.edit(path, applyStateEdits(text, edit(text)))
      },
      notice: (message) => {
        this.notices.push(message)
      },
      saveBase: () => undefined,
    }
  }

  /** Index every note. */
  async build(): Promise<void> {
    return this.updater.build()
  }

  /** Change a note as the user would: new text and time, then the index update. */
  async edit(path: string, text: string): Promise<void> {
    this.lastMtime += 1
    this.notes.set(path, { text, mtime: this.lastMtime })
    return this.updater.noteChanged({ path, mtime: this.lastMtime })
  }

  text(path: string): string {
    return this.note(path).text
  }

  private note(path: string): Note {
    const note = this.notes.get(path)
    if (!note) {
      throw new Error(`Note not found: ${path}`)
    }
    return note
  }
}
