// Test helpers for the state sync tests, shared by several test files.
import { blockIdsIn } from './checklist_index.js'
import type { NoteSnapshot } from './read_note.js'
import { StateSync, type SyncIo } from './state_sync.js'
import { EMPTY_BASE, type SyncBase } from './sync_base.js'

/** An in-memory vault. Its index is always current. */
export class FakeIo implements SyncIo {
  readonly writes: string[] = []
  readonly notices: string[] = []
  readonly saved: SyncBase[] = []
  readonly reads: string[] = []
  readonly failingWrites = new Set<string>()
  readonly failingReads = new Set<string>()
  /** Runs before a write is applied, as an edit by the user would. */
  beforeWrite: (path: string) => void = () => undefined
  private readonly notes = new Map<string, NoteSnapshot>()

  set(path: string, text: string, mtime = 1, lineTimes?: ReadonlyMap<number, number>): void {
    this.notes.set(path, { path, text, mtime, ...(lineTimes && { lineTimes }) })
  }

  /** Set a note that is open in an editor, with the time of the last edit. */
  setOpen(
    path: string,
    text: string,
    editedAt: number,
    lineTimes: ReadonlyMap<number, number> = new Map(),
  ): void {
    this.notes.set(path, { path, text, mtime: 1, lineTimes, editedAt })
  }

  remove(path: string): void {
    this.notes.delete(path)
  }

  text(path: string): string | undefined {
    return this.notes.get(path)?.text
  }

  usedIds(): ReadonlySet<string> {
    return new Set(
      Array.from(this.notes.values()).flatMap(({ text }) => Array.from(blockIdsIn(text))),
    )
  }

  pathsWith(ids: ReadonlySet<string>): readonly string[] {
    return Array.from(this.notes.values())
      .filter(({ text }) => Array.from(blockIdsIn(text)).some((id) => ids.has(id)))
      .map(({ path }) => path)
      .sort()
  }

  async read(path: string): Promise<NoteSnapshot | undefined> {
    this.reads.push(path)
    await Promise.resolve()
    if (this.failingReads.has(path)) {
      throw new Error('read failed')
    }
    return this.notes.get(path)
  }

  async write(path: string, edit: (text: string) => string): Promise<void> {
    await Promise.resolve()
    if (this.failingWrites.has(path)) {
      throw new Error('write failed')
    }
    this.beforeWrite(path)
    const text = edit(this.text(path) ?? '')
    this.writes.push(path)
    this.set(path, text, 100)
  }

  notice(message: string): void {
    this.notices.push(message)
  }

  saveBase(base: SyncBase): void {
    this.saved.push(base)
  }
}

/** A checklist with two items. */
export function list(passport: string, charger = ' '): string {
  return `- [${passport}] Passport ^ci-a\n- [${charger}] Charger ^ci-b\n\n^ck-a\n`
}

export function mirror(state: string): string {
  return `- [${state}] Passport ^ci-a\n`
}

/** A copy that an invalid item ID disables. */
export const BROKEN = '- [ ] Passport ^ci-a\n- [ ] B ^ci-b_\n\n^ck-a\n'

/** A vault that is in sync, and the engine after its first sync. */
export async function synced(
  notes: Readonly<Record<string, string>>,
): Promise<{ io: FakeIo; sync: StateSync }> {
  const io = new FakeIo()
  for (const [path, text] of Object.entries(notes)) {
    io.set(path, text)
  }
  const sync = new StateSync(io, EMPTY_BASE)
  await sync.syncAll()
  io.writes.length = 0
  io.saved.length = 0
  io.reads.length = 0
  return { io, sync }
}

/** Set the text of a note, newer than any before, and sync it. */
export async function change(
  io: FakeIo,
  sync: StateSync,
  path: string,
  text: string,
): Promise<void> {
  io.set(path, text, 200)
  await sync.noteChanged(path)
}
