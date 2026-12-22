import {
  type BehindUpdate,
  type SkippedItems,
  skippedItems,
  withBehind,
  withMovedNote,
} from './behind.js'
import {
  type ChecklistCopy,
  type Diagnostic,
  type ItemContent,
  parseNote,
} from './checklist_parser.js'
import { type NoteSnapshot, occurrencesById, type ReadNote, toReadNote } from './read_note.js'
import { mergeState } from './state_merge.js'
import { itemLines, type StateEdit, stateEdits, statesById } from './state_writer.js'
import { prunedBase, type SyncBase, withChecklists, withItems } from './sync_base.js'

/** What the engine needs from the outside. The plugin adapts Obsidian; tests use a fake. */
export interface SyncIo {
  /** Every `ck-` and `ci-` ID in the vault, with prefix. */
  usedIds(): ReadonlySet<string>
  /** Notes that may hold any of these IDs. */
  pathsWith(ids: ReadonlySet<string>): readonly string[]
  /** Current text, from the open editor if any. Undefined if the note is gone. */
  read(path: string): Promise<NoteSnapshot | undefined>
  /** Compute edits from the note's text at the time of writing, and apply them. */
  write(path: string, edit: (text: string) => readonly StateEdit[]): Promise<void>
  /** Tell the user something they can act on. */
  notice(message: string): void
  /** The base changed and should be stored. */
  saveBase(base: SyncBase): void
}

/** The notes one sync works on. */
interface ReadResult {
  readonly notes: readonly ReadNote[]
  /** Notes that exist but could not be read. */
  readonly failedPaths: readonly string[]
}

/** A rename, or a delete if there is no new path. */
interface NoteMove {
  readonly path: string
  readonly newPath: string | undefined
}

/** What a merge decided. */
interface Decision {
  /** The state every occurrence gets, by item ID. */
  readonly states: ReadonlyMap<string, string>
  /** The items whose base changes. */
  readonly baseItems: ReadonlyMap<string, ItemContent>
  /** The base state before the merge, for the items in `baseItems` that had one. */
  readonly oldStates: ReadonlyMap<string, string>
  readonly notices: ReadonlySet<string>
}

/** A note after its write, with what it did not get. */
interface WrittenNote {
  readonly note: ReadNote
  readonly skipped: SkippedItems
  /** By item ID: the state that was read but could not be replaced. */
  readonly failedStates: ReadonlyMap<string, string>
}

/**
 * Keeps the check state of every item equal in all its copies and mirrors (see ADR 0002). Syncs
 * run one at a time, and none of them throws: errors are logged.
 *
 * The base stops loops: after a sync it holds the merged states, so the change events of our own
 * writes find nothing that differs from it.
 */
export class StateSync {
  private currentBase: SyncBase
  /** Settles when every queued sync is done; never rejects. */
  private tail: Promise<void> = Promise.resolve()
  /** Syncs of single notes that have not started. */
  private readonly queued = new Map<string, Promise<void>>()
  /** The diagnostics last shown for a note, so that the same ones are not shown again. */
  private readonly reported = new Map<string, string>()

  /** Renamed and deleted notes since the running sync started, in order. */
  private moves: NoteMove[] = []

  private readonly io: SyncIo

  constructor(io: SyncIo, base: SyncBase) {
    this.io = io
    this.currentBase = base
  }

  /** What was last synced. */
  get base(): SyncBase {
    return this.currentBase
  }

  /** Sync the states that changed in one note. Joins a sync of that note that has not started. */
  async noteChanged(path: string): Promise<void> {
    const waiting = this.queued.get(path)
    if (waiting) {
      return waiting
    }
    const sync = this.enqueue(async () => {
      this.queued.delete(path)
      await this.syncNote(path)
    })
    this.queued.set(path, sync)
    return sync
  }

  /** Sync every item in the vault. Call it once the index is built. */
  async syncAll(): Promise<void> {
    return this.enqueue(async () => {
      const usedIds = this.io.usedIds()
      const read = await this.readNotes(this.io.pathsWith(usedIds))
      await this.mergeItems(read, usedIds)
      this.recordNewChecklists(read.notes)
      // Asked again, because notes can be renamed during the sync.
      const paths = new Set(this.io.pathsWith(usedIds))
      this.updateBase(prunedBase(this.currentBase, usedIds, paths))
    })
  }

  /** The note was deleted, or renamed if there is a new path. */
  noteMoved(path: string, newPath?: string): void {
    this.reported.delete(path)
    this.moves.push({ path, newPath })
    this.updateBase(withMovedNote(this.currentBase, path, newPath))
  }

  /** The path a note has now that had `path` when the running sync read it. */
  private currentPath(path: string): string | undefined {
    return this.moves.reduce<string | undefined>(
      (current, move) => (current === move.path ? move.newPath : current),
      path,
    )
  }

  private async enqueue(job: () => Promise<void>): Promise<void> {
    const previous = this.tail
    const run = async (): Promise<void> => {
      await previous
      this.moves = []
      try {
        await job()
      } catch (error) {
        console.error('Failed to sync check states', error)
      }
    }
    this.tail = run()
    return this.tail
  }

  private async syncNote(path: string): Promise<void> {
    const {
      notes: [source],
    } = await this.readNotes([path])
    if (!source) {
      return
    }
    const changedIds = new Set(
      source.occurrences
        .filter(({ id, state }) => state !== this.currentBase.items.get(id)?.state)
        .map(({ id }) => id),
    )
    const others = await this.readNotes(
      changedIds.size === 0 ? [] : this.io.pathsWith(changedIds).filter((other) => other !== path),
    )
    await this.mergeItems({ ...others, notes: [source, ...others.notes] }, changedIds)
    this.recordNewChecklists([source])
  }

  /** Read and parse notes, and report their diagnostics. Notes that are gone are left out. */
  private async readNotes(paths: readonly string[]): Promise<ReadResult> {
    const results = await Promise.all(paths.map((path) => this.readSnapshot(path)))
    const notes = results.flatMap((result) =>
      typeof result === 'object'
        ? [toReadNote(result, this.currentBase.behind.get(result.path))]
        : [],
    )
    for (const { path, parsed } of notes) {
      this.reportDiagnostics(path, parsed.diagnostics)
    }
    return { notes, failedPaths: paths.filter((_, i) => results[i] === 'failed') }
  }

  private async readSnapshot(path: string): Promise<NoteSnapshot | 'failed' | undefined> {
    try {
      return await this.io.read(path)
    } catch (error) {
      console.error(`Failed to read ${path} for checklist sync`, error)
      return 'failed'
    }
  }

  /** Give every occurrence of these items in the notes the merged state, and update the base. */
  private async mergeItems(
    { notes, failedPaths }: ReadResult,
    itemIds: ReadonlySet<string>,
  ): Promise<void> {
    const decision = this.decide(notes, itemIds)
    const written = await Promise.all(notes.map((note) => this.writeStates(note, decision.states)))
    // After the writes: if Obsidian closes in between, notes that already agree are no conflict,
    // but notes that lag behind a newer base would look changed.
    const base = withItems(this.currentBase, decision.baseItems)
    this.updateBase(
      withBehind(base, [
        ...written.flatMap((result) => {
          const path = this.currentPath(result.note.path)
          return path === undefined ? [] : [behindUpdate(path, result, decision, base)]
        }),
        ...failedPaths.flatMap((oldPath) => {
          const path = this.currentPath(oldPath)
          return path === undefined ? [] : [this.unreadUpdate(path, decision)]
        }),
      ]),
    )
    for (const message of decision.notices) {
      this.io.notice(message)
    }
  }

  private decide(notes: readonly ReadNote[], itemIds: ReadonlySet<string>): Decision {
    const states = new Map<string, string>()
    const baseItems = new Map<string, ItemContent>()
    const oldStates = new Map<string, string>()
    const notices = new Set<string>()
    for (const [id, occurrences] of occurrencesById(notes, itemIds)) {
      const known = this.currentBase.items.get(id)
      const merged = mergeState(known?.state, occurrences)
      if (merged) {
        const { state, winner, ambiguousIn } = merged
        states.set(id, state)
        if (!known) {
          baseItems.set(id, winner.content)
        } else if (state !== known.state) {
          // Only the state is synced, so the text in the base stays as last synced.
          baseItems.set(id, { ...known, state })
          oldStates.set(id, known.state)
        }
        if (ambiguousIn !== undefined) {
          notices.add(
            `Two copies of an item in ${ambiguousIn} were changed differently. Kept "[${state}]".`,
          )
        }
      }
    }
    return { states, baseItems, oldStates, notices }
  }

  private async writeStates(
    note: ReadNote,
    states: ReadonlyMap<string, string>,
  ): Promise<WrittenNote> {
    const { path, occurrences } = note
    const outdated = occurrences.filter(({ id, state }) => (states.get(id) ?? state) !== state)
    if (outdated.length === 0) {
      return { note, skipped: note.skipped, failedStates: new Map() }
    }
    // A state that changed since the note was read is a newer edit by the user. It stays, and its
    // own change event syncs it.
    const readStates = statesById(occurrences)
    let { skipped } = note
    try {
      await this.io.write(path, (text) => {
        // The user can break a line after the note was read.
        skipped = skippedItems(text, itemLines(parseNote(text)))
        return stateEdits(text, states, readStates)
      })
    } catch (error) {
      console.error(`Failed to write check states to ${path}`, error)
      // Reversed, so that the highest line of an item wins.
      const failedStates = new Map([...outdated].reverse().map(({ id, state }) => [id, state]))
      return { note, skipped, failedStates }
    }
    return { note, skipped, failedStates: new Map() }
  }

  /** A note that could not be read lags behind for every changed item it has in the index. */
  private unreadUpdate(path: string, { oldStates }: Decision): BehindUpdate {
    const added = new Map(
      Array.from(oldStates).filter(([id]) => this.io.pathsWith(new Set([id])).includes(path)),
    )
    return { path, added, replaced: new Map(), cleared: new Set() }
  }

  /** Store the structure of checklists the base does not know, from their newest copy. */
  private recordNewChecklists(notes: readonly ReadNote[]): void {
    const newest = new Map<string, { readonly copy: ChecklistCopy; readonly mtime: number }>()
    for (const { mtime, parsed } of notes) {
      for (const copy of parsed.checklists) {
        const best = newest.get(copy.id)
        // Notes come sorted by path, and copies by line, so the first one wins a tie.
        if (!this.currentBase.checklists.has(copy.id) && (!best || mtime > best.mtime)) {
          newest.set(copy.id, { copy, mtime })
        }
      }
    }
    const found = new Map(Array.from(newest, ([id, { copy }]) => [id, copy]))
    this.updateBase(withChecklists(this.currentBase, found))
  }

  private updateBase(base: SyncBase): void {
    // The functions in sync_base.ts return the same object when nothing changed.
    if (base !== this.currentBase) {
      this.currentBase = base
      this.io.saveBase(base)
    }
  }

  private reportDiagnostics(path: string, diagnostics: readonly Diagnostic[]): void {
    const [first] = diagnostics
    if (!first) {
      this.reported.delete(path)
      return
    }
    const key = diagnostics.map(({ code, line }) => `${code}:${line}`).join(',')
    if (this.reported.get(path) !== key) {
      this.reported.set(path, key)
      this.io.notice(
        `Checklist sync skipped part of ${path}: ${first.message} (line ${first.line + 1}).`,
      )
    }
  }
}

/** Which items of a note lag behind the new base after a sync, and which are in step again. */
function behindUpdate(
  path: string,
  { note, skipped, failedStates }: WrittenNote,
  { states, oldStates }: Decision,
  base: SyncBase,
): BehindUpdate {
  const isSkipped = (id: string): boolean => skipped.broken.has(id) || skipped.hidden.has(id)
  // An item that was not merged here can still have a state that differs from the base.
  const isInStep = (itemId: string): boolean =>
    states.has(itemId) ||
    note.occurrences.every(
      ({ id, state }) => id !== itemId || state === base.items.get(itemId)?.state,
    )
  const entries = Array.from(base.behind.get(path)?.keys() ?? [])
  return {
    path,
    added: new Map(Array.from(oldStates).filter(([id]) => isSkipped(id))),
    // The entry of a skipped line is about that line, so it stays.
    replaced: new Map(Array.from(failedStates).filter(([id]) => !isSkipped(id))),
    cleared: new Set(entries.filter((id) => !isSkipped(id) && isInStep(id))),
  }
}
