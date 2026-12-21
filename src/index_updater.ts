import { blockIdsIn, type ChecklistIndex } from './checklist_index.js'
import { parseNote } from './checklist_parser.js'

/** A note as the updater sees it. */
export interface NoteFile {
  readonly path: string
  readonly mtime: number
}

/** Where the updater reads notes from. The plugin adapts `app.vault`; tests use a fake. */
export interface NoteSource {
  /** Every Markdown note in the vault. */
  listNotes(): readonly NoteFile[]
  read(file: NoteFile): Promise<string>
}

/**
 * Reads notes and feeds the index. Reads finish in any order, so each operation on a path takes a
 * new generation number, and a read is applied only if its path still has the number it started
 * with. A failed read is logged and leaves the index entry unchanged; no method throws.
 */
export class IndexUpdater {
  private counter = 0
  // Entries stay after a delete or rename: dropping one would let an old read match again.
  private readonly generations = new Map<string, number>()
  /** Path to generation of the read in flight. */
  private readonly inFlight = new Map<string, number>()

  private readonly source: NoteSource
  private readonly index: ChecklistIndex

  constructor(source: NoteSource, index: ChecklistIndex) {
    this.source = source
    this.index = index
  }

  /** Read and index every note, one after another. */
  async build(): Promise<void> {
    // Every generation is taken before the first await, so that a note changed, deleted or renamed
    // away before its turn is skipped.
    const planned = this.source
      .listNotes()
      .map((file) => ({ file, gen: this.nextGeneration(file.path) }))
    for (const { file, gen } of planned) {
      await this.readAndApply(file, gen)
    }
  }

  /** A note was created or modified: read it once and replace its entry. */
  async noteChanged(file: NoteFile): Promise<void> {
    await this.readAndApply(file, this.nextGeneration(file.path))
  }

  /** A note was deleted. */
  noteDeleted(path: string): void {
    this.nextGeneration(path)
    this.index.removeNote(path)
    this.inFlight.delete(path)
  }

  /** A note was renamed. */
  async noteRenamed(file: NoteFile, oldPath: string): Promise<void> {
    const wasReading = this.inFlight.has(oldPath)
    this.nextGeneration(oldPath)
    this.inFlight.delete(oldPath)
    const moved = this.index.renameNote(oldPath, file.path)
    if (wasReading || !moved) {
      await this.noteChanged(file)
    } else {
      // The moved entry is current: cancel any older read of the new path.
      this.nextGeneration(file.path)
      this.inFlight.delete(file.path)
    }
  }

  private nextGeneration(path: string): number {
    this.counter += 1
    this.generations.set(path, this.counter)
    return this.counter
  }

  private async readAndApply(file: NoteFile, gen: number): Promise<void> {
    if (this.generations.get(file.path) !== gen) {
      return
    }
    this.inFlight.set(file.path, gen)
    let text: string
    try {
      text = await this.source.read(file)
    } catch (error) {
      // A read cancelled by a delete or rename often fails because the file is gone.
      if (this.generations.get(file.path) === gen) {
        console.error(`Failed to read ${file.path} for the checklist index`, error)
      }
      return
    } finally {
      if (this.inFlight.get(file.path) === gen) {
        this.inFlight.delete(file.path)
      }
    }
    if (this.generations.get(file.path) === gen) {
      this.index.setNote(file.path, file.mtime, parseNote(text), blockIdsIn(text))
    }
  }
}
