import { type BehindUpdate, NOT_BEHIND, withBehind, withMovedNote } from './behind.js'
import { blockIdsIn } from './checklist_index.js'
import type { ParseOptions } from './checklist_parser.js'
import { applyDecision } from './checklist_writer.js'
import { itemsWithUserId, withNewItemIds } from './new_items.js'
import { type NoteSnapshot, type ReadNote, toReadNote } from './read_note.js'
import { prunedBase, type SyncBase } from './sync_base.js'
import {
  behindUpdate,
  contestedIds,
  type Decision,
  decide,
  differentIds,
  filterNote,
  type ItemOwner,
  itemOwnerIn,
  withDecision,
  type WrittenNote,
} from './sync_decision.js'

/** What the engine needs from the outside. The plugin adapts Obsidian; tests use a fake. */
export interface SyncIo {
  /** Every `ck-` and `ci-` ID in the vault and in open editors, with prefix. */
  usedIds(): ReadonlySet<string>
  /** Notes that may hold any of these IDs. */
  pathsWith(ids: ReadonlySet<string>): readonly string[]
  /** Current text, from the open editor if any. Undefined if the note is gone. */
  read(path: string): Promise<NoteSnapshot | undefined>
  /**
   * Replace the note's text at the time of writing by what `edit` returns for it. If `edit` throws,
   * nothing is written anywhere, and the error is passed on.
   */
  write(path: string, edit: (text: string) => string): Promise<void>
  /** Tell the user something they can act on. */
  notice(message: string): void
  /** The base changed and should be stored. */
  saveBase(base: SyncBase): void
}

/** The notes one sync works on. */
interface ReadResult {
  readonly notes: readonly ReadNote[]
  /** The items and checklists to merge. */
  readonly ids: ReadonlySet<string>
  /** How the notes were parsed. */
  readonly options: ParseOptions
  /** Notes that exist but could not be read. */
  readonly failedPaths: readonly string[]
}

/** The snapshots read so far, by path. */
type Snapshots = ReadonlyMap<string, NoteSnapshot | 'failed' | undefined>

/** A rename, or a delete if there is no new path. */
interface NoteMove {
  readonly path: string
  readonly newPath: string | undefined
}

/** Something in a note that sync cannot use. */
interface NoteProblem {
  /** 0-based line number. */
  readonly line: number
  readonly message: string
  /** The same problem has the same key, so that it is shown only once. */
  readonly key: string
}

/**
 * Keeps every checklist equal in all its copies, and every item in its mirrors too (see ADR 0002).
 * Syncs run one at a time, and none of them throws: errors are logged.
 *
 * The base stops loops: after a sync it holds the merged content, so the change events of our own
 * writes find nothing that differs from it.
 */
export class StateSync {
  private currentBase: SyncBase
  /** Settles when every queued sync is done; never rejects. */
  private tail: Promise<void> = Promise.resolve()
  /** Syncs of single notes that have not started. */
  private readonly queued = new Map<string, Promise<void>>()
  /** The problems last shown for a note, so that the same ones are not shown again. */
  private readonly reported = new Map<string, string>()

  /** Renamed and deleted notes since the running round started, in order. */
  private moves: NoteMove[] = []
  /** IDs given to new items by the running sync. The index may not know them yet. */
  private newIds = new Set<string>()

  private readonly io: SyncIo

  constructor(io: SyncIo, base: SyncBase) {
    this.io = io
    this.currentBase = base
  }

  /** What was last synced. */
  get base(): SyncBase {
    return this.currentBase
  }

  /** Sync what changed in one note. Joins a sync of that note that has not started. */
  async noteChanged(path: string): Promise<void> {
    const waiting = this.queued.get(path)
    if (waiting) {
      return waiting
    }
    const sync = this.enqueue(async () => {
      this.queued.delete(path)
      await this.syncNotes([path])
    })
    this.queued.set(path, sync)
    return sync
  }

  /** Sync every item in the vault. Call it once the index is built. */
  async syncAll(): Promise<void> {
    return this.enqueue(async () => {
      await this.syncNotes(this.io.pathsWith(this.io.usedIds()))
      // Asked again, because notes can change during the sync.
      const usedIds = new Set([...this.io.usedIds(), ...this.newIds])
      this.updateBase(prunedBase(this.currentBase, usedIds, new Set(this.io.pathsWith(usedIds))))
    })
  }

  /** The note was deleted, or renamed if there is a new path. */
  noteMoved(path: string, newPath?: string): void {
    this.reported.delete(path)
    this.moves.push({ path, newPath })
    this.updateBase(withMovedNote(this.currentBase, path, newPath))
  }

  /** The path a note has now that had `path` when the running round read it. */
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
      this.newIds = new Set()
      try {
        await job()
      } catch (error) {
        console.error('Failed to sync checklists', error)
      }
    }
    this.tail = run()
    return this.tail
  }

  /**
   * Sync what changed in these notes, and what that changes in turn: an item removed from one
   * checklist can already stand in another one, where it was a mirror so far. The notes with such
   * an item are synced again. Each item gets only one such round, so this ends.
   */
  private async syncNotes(
    paths: readonly string[],
    seenIds: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const removedIds = Array.from(await this.syncOnce(paths)).filter((id) => !seenIds.has(id))
    if (removedIds.length > 0) {
      const next = this.io.pathsWith(new Set(removedIds))
      await this.syncNotes(next, new Set([...seenIds, ...removedIds]))
    }
  }

  /** Returns the items that are in no checklist any more. */
  private async syncOnce(paths: readonly string[]): Promise<ReadonlySet<string>> {
    // The notes are read again in every round, with the paths they have by then.
    this.moves = []
    const itemOwner = itemOwnerIn(this.currentBase)
    const snapshots = await this.readSnapshots(paths, new Map())
    const read = await this.readAffected(await this.withNewIds(snapshots, itemOwner), itemOwner)
    for (const note of read.notes) {
      this.reportProblems(note)
    }
    const decision = decide(this.currentBase, itemOwner, read.notes, read.ids)
    const written = await Promise.all(
      read.notes.map((note) => this.writeNote(note, decision, read.options)),
    )
    this.finish(decision, written, read.failedPaths)
    return decision.removedIds
  }

  /** `known` and the snapshots of these paths. */
  private async readSnapshots(paths: readonly string[], known: Snapshots): Promise<Snapshots> {
    const read = await Promise.all(
      paths.map(async (path) => [path, await this.readSnapshot(path)] as const),
    )
    return new Map([...known, ...read])
  }

  private async readSnapshot(path: string): Promise<NoteSnapshot | 'failed' | undefined> {
    try {
      return await this.io.read(path)
    } catch (error) {
      console.error(`Failed to read ${path} for checklist sync`, error)
      return 'failed'
    }
  }

  /** Give the new items of the notes an ID, and return the notes as they are then. */
  private async withNewIds(snapshots: Snapshots, itemOwner: ItemOwner): Promise<Snapshots> {
    // This runs after every edit of a note, so notes without a checklist are left out first.
    const candidates = Array.from(snapshots.values()).flatMap((snapshot) =>
      typeof snapshot === 'object' && snapshot.text.includes('^ck-') ? [snapshot] : [],
    )
    if (candidates.length === 0) {
      return snapshots
    }
    const usedIds = this.io.usedIds()
    const writes: Array<Promise<readonly [string, NoteSnapshot]>> = []
    for (const snapshot of candidates) {
      const avoid = new Set([...usedIds, ...this.newIds])
      const text = withNewItemIds(snapshot.text, avoid, { itemOwner })
      if (text !== snapshot.text) {
        const oldIds = blockIdsIn(snapshot.text)
        Array.from(blockIdsIn(text))
          .filter((id) => !oldIds.has(id))
          .forEach((id) => this.newIds.add(id))
        writes.push(this.writeNewIds(snapshot, text))
      }
    }
    return new Map([...snapshots, ...(await Promise.all(writes))])
  }

  private async writeNewIds(
    snapshot: NoteSnapshot,
    text: string,
  ): Promise<readonly [string, NoteSnapshot]> {
    const { path } = snapshot
    if (!(await this.write(path, snapshot.text, text))) {
      // Without an ID the items stay in this copy until the next sync of the note.
      return [path, snapshot]
    }
    const current = await this.readSnapshot(path)
    // The write is no edit by the user: the times stay, or an old note would now be the newest.
    return typeof current === 'object' && current.text !== text
      ? [path, current]
      : [path, { ...snapshot, text }]
  }

  /**
   * Read every note that has to change with the given ones: those with an item or a checklist that
   * differs from the base in a note read so far, until there are no more.
   */
  private async readAffected(snapshots: Snapshots, itemOwner: ItemOwner): Promise<ReadResult> {
    const base = this.currentBase
    const uncontested = this.toReadNotes(snapshots, { itemOwner, requiresItemIds: true })
    const differing = idsIn(uncontested, base, itemOwner)
    const missing =
      differing.size === 0
        ? []
        : this.io.pathsWith(differing).filter((path) => !snapshots.has(path))
    if (missing.length > 0) {
      return this.readAffected(await this.readSnapshots(missing, snapshots), itemOwner)
    }
    const contested = contestedIds(base, itemOwner, uncontested)
    const options = { itemOwner, requiresItemIds: true, contestedIds: contested }
    const notes = contested.size === 0 ? uncontested : this.toReadNotes(snapshots, options)
    return {
      notes,
      ids: contested.size === 0 ? differing : idsIn(notes, base, itemOwner),
      options,
      failedPaths: Array.from(snapshots).flatMap(([path, result]) =>
        result === 'failed' ? [path] : [],
      ),
    }
  }

  private toReadNotes(snapshots: Snapshots, options: ParseOptions): readonly ReadNote[] {
    return Array.from(snapshots.values()).flatMap((snapshot) =>
      typeof snapshot === 'object'
        ? [toReadNote(snapshot, this.currentBase.behind.get(snapshot.path), options)]
        : [],
    )
  }

  private async writeNote(
    note: ReadNote,
    { target }: Decision,
    options: ParseOptions,
  ): Promise<WrittenNote> {
    const { path, text } = note
    let next: string
    try {
      next = applyDecision(text, target, options)
    } catch (error) {
      console.error(`Failed to update the checklists of ${path}`, error)
      return { note, isWritten: false }
    }
    return { note, isWritten: next === text || (await this.write(path, text, next)) }
  }

  /**
   * Write a note that was read as `oldText`. Returns false if that fails, or if the note has another
   * text by now: that is a newer edit by the user, and its own change event syncs it.
   */
  private async write(path: string, oldText: string, newText: string): Promise<boolean> {
    const outdated = new Error(`${path} changed after it was read`)
    try {
      await this.io.write(path, (text) => {
        if (text !== oldText) {
          throw outdated
        }
        return newText
      })
      return true
    } catch (error) {
      if (error !== outdated) {
        console.error(`Failed to write the checklists of ${path}`, error)
      }
      return false
    }
  }

  /** Store the result of a sync, and tell the user about guesses. */
  private finish(
    decision: Decision,
    written: readonly WrittenNote[],
    failedPaths: readonly string[],
  ): void {
    // After the writes: if Obsidian closes in between, notes that already agree are no conflict,
    // but notes that lag behind a newer base would look changed.
    const base = withDecision(this.currentBase, decision)
    this.updateBase(
      withBehind(base, [
        ...written.flatMap((result) => {
          const path = this.currentPath(result.note.path)
          return path === undefined
            ? []
            : [behindUpdate(path, result, decision, base.behind.get(path) ?? NOT_BEHIND)]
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

  /** A note that could not be read lags behind for everything that changed and that it has. */
  private unreadUpdate(path: string, { old }: Decision): BehindUpdate {
    const added = filterNote(old, (id) => this.io.pathsWith(new Set([id])).includes(path))
    return { path, added, replaced: NOT_BEHIND, cleared: new Set() }
  }

  private updateBase(base: SyncBase): void {
    // The functions that change the base return the same object when nothing changed.
    if (base !== this.currentBase) {
      this.currentBase = base
      this.io.saveBase(base)
    }
  }

  private reportProblems({ path, text, parsed }: ReadNote): void {
    const problems: readonly NoteProblem[] = [
      ...parsed.diagnostics.map(({ code, line, message }) => ({
        line,
        message,
        key: `${code}:${line}`,
      })),
      ...itemsWithUserId(text, parsed).map((item) => ({
        line: item.line,
        message: 'The item ends with a block ID of your own, so it stays in this copy only',
        key: `user-id:${item.text}`,
      })),
    ]
    const [first] = problems
    if (!first) {
      this.reported.delete(path)
      return
    }
    const key = problems.map((problem) => problem.key).join(',')
    if (this.reported.get(path) !== key) {
      this.reported.set(path, key)
      this.io.notice(
        `Checklist sync skipped part of ${path}: ${first.message} (line ${first.line + 1}).`,
      )
    }
  }
}

function idsIn(
  notes: readonly ReadNote[],
  base: SyncBase,
  itemOwner: ItemOwner,
): ReadonlySet<string> {
  return new Set(notes.flatMap((note) => Array.from(differentIds(base, itemOwner, note))))
}
