import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChecklistIndex } from './checklist_index.js'
import { IndexUpdater, type NoteFile, type NoteSource } from './index_updater.js'

const ITEM = 'ci-p3x7ka'

function note(text: string): string {
  return `- [ ] ${text} ^${ITEM}\n`
}

/** An in-memory vault. A held read returns the text of the time it started, once released. */
class FakeSource implements NoteSource {
  private readonly notes = new Map<string, { text: string; mtime: number }>()
  private readonly held = new Map<string, Promise<void>>()
  private readonly reads: string[] = []

  write(path: string, text: string, mtime = 1): NoteFile {
    this.notes.set(path, { text, mtime })
    return { path, mtime }
  }

  remove(path: string): void {
    this.notes.delete(path)
  }

  /** Make the next read of `path` wait until the returned function is called. */
  hold(path: string): () => void {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.held.set(path, promise)
    return resolve
  }

  readCount(path: string): number {
    return this.reads.filter((read) => read === path).length
  }

  listNotes(): readonly NoteFile[] {
    return Array.from(this.notes, ([path, { mtime }]) => ({ path, mtime }))
  }

  async read({ path }: NoteFile): Promise<string> {
    this.reads.push(path)
    const current = this.notes.get(path)
    const wait = this.held.get(path)
    this.held.delete(path)
    await wait
    if (!current) {
      throw new Error(`Note not found: ${path}`)
    }
    return current.text
  }
}

function setup(notes: Readonly<Record<string, string>> = {}) {
  const source = new FakeSource()
  for (const [path, text] of Object.entries(notes)) {
    source.write(path, note(text))
  }
  const index = new ChecklistIndex()
  const updater = new IndexUpdater(source, index)
  const indexed = (): string[] =>
    index.occurrences(ITEM).map(({ path, content }) => `${path}: ${content.text}`)
  return { source, index, updater, indexed }
}

describe('IndexUpdater', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reads and indexes every note once on build', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'A', 'b.md': 'B' })
    await updater.build()
    expect(indexed()).toEqual(['a.md: A', 'b.md: B'])
    expect([source.readCount('a.md'), source.readCount('b.md')]).toEqual([1, 1])
  })

  it('reads only the changed note', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'A', 'b.md': 'B' })
    await updater.build()
    await updater.noteChanged(source.write('a.md', note('A2'), 2))
    expect(indexed()).toEqual(['a.md: A2', 'b.md: B'])
    expect([source.readCount('a.md'), source.readCount('b.md')]).toEqual([2, 1])
  })

  it('removes a deleted note', async () => {
    const { updater, indexed } = setup({ 'a.md': 'A' })
    await updater.build()
    updater.noteDeleted('a.md')
    expect(indexed()).toEqual([])
  })

  it('moves a renamed note without reading it', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'A' })
    await updater.build()
    await updater.noteRenamed({ path: 'b.md', mtime: 1 }, 'a.md')
    expect(indexed()).toEqual(['b.md: A'])
    expect(source.readCount('b.md')).toBe(0)
  })

  it('drops the build read of a note that changed meanwhile', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'Old' })
    const release = source.hold('a.md')
    const build = updater.build()
    await updater.noteChanged(source.write('a.md', note('New'), 2))
    release()
    await build
    expect(indexed()).toEqual(['a.md: New'])
  })

  it('keeps the later of two changes when the earlier read finishes last', async () => {
    const { source, updater, indexed } = setup()
    const release = source.hold('a.md')
    const first = updater.noteChanged(source.write('a.md', note('First')))
    await updater.noteChanged(source.write('a.md', note('Second'), 2))
    release()
    await first
    expect(indexed()).toEqual(['a.md: Second'])
  })

  it('leaves out a note deleted while it was read', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'A' })
    const release = source.hold('a.md')
    const build = updater.build()
    updater.noteDeleted('a.md')
    release()
    await build
    expect(indexed()).toEqual([])
  })

  it('reads the new path of a note renamed while it was read', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'A' })
    await updater.build()
    const release = source.hold('a.md')
    const change = updater.noteChanged(source.write('a.md', note('A2'), 2))
    source.remove('a.md')
    await updater.noteRenamed(source.write('b.md', note('A2'), 2), 'a.md')
    release()
    await change
    expect(indexed()).toEqual(['b.md: A2'])
  })

  it('does not read again a note that changed before build reached it', async () => {
    const { source, index, updater, indexed } = setup({ 'a.md': 'A', 'b.md': 'B' })
    const release = source.hold('a.md')
    const build = updater.build()
    await updater.noteChanged(source.write('b.md', note('B2'), 2))
    release()
    await build
    expect(source.readCount('b.md')).toBe(1)
    expect(indexed()).toEqual(['a.md: A', 'b.md: B2'])
    expect(index.occurrences(ITEM).map(({ mtime }) => mtime)).toEqual([1, 2])
  })

  it('does not read a note deleted before build reached it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source, updater, indexed } = setup({ 'a.md': 'A', 'b.md': 'B' })
    const release = source.hold('a.md')
    const build = updater.build()
    source.remove('b.md')
    updater.noteDeleted('b.md')
    release()
    await build
    expect(source.readCount('b.md')).toBe(0)
    expect(error).not.toHaveBeenCalled()
    expect(indexed()).toEqual(['a.md: A'])
  })

  it('reads only the new path of a note renamed before build reached it', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'A', 'b.md': 'B' })
    const release = source.hold('a.md')
    const build = updater.build()
    source.remove('b.md')
    await updater.noteRenamed(source.write('c.md', note('B')), 'b.md')
    release()
    await build
    expect([source.readCount('b.md'), source.readCount('c.md')]).toEqual([0, 1])
    expect(indexed()).toEqual(['a.md: A', 'c.md: B'])
  })

  it('reads a note renamed from a path that is not indexed', async () => {
    const { source, updater, indexed } = setup()
    await updater.noteRenamed(source.write('x.md', note('X')), 'x.txt')
    expect(source.readCount('x.md')).toBe(1)
    expect(indexed()).toEqual(['x.md: X'])
  })

  it('drops a pending read of the path that a note is renamed onto', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'Moved' })
    await updater.build()
    const release = source.hold('b.md')
    const stale = updater.noteChanged(source.write('b.md', note('Stale')))
    await updater.noteRenamed(source.write('b.md', note('Moved')), 'a.md')
    release()
    await stale
    expect(indexed()).toEqual(['b.md: Moved'])
  })

  it('keeps the old entry when reading a changed note fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source, updater, indexed } = setup({ 'a.md': 'A' })
    await updater.build()
    vi.spyOn(source, 'read').mockRejectedValueOnce(new Error('disk'))
    await updater.noteChanged(source.write('a.md', note('A2'), 2))
    expect(error).toHaveBeenCalledOnce()
    expect(indexed()).toEqual(['a.md: A'])
  })

  it('does not log a read that fails after its note was deleted', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source, updater } = setup()
    const { promise, reject } = Promise.withResolvers<string>()
    vi.spyOn(source, 'read').mockReturnValueOnce(promise)
    const change = updater.noteChanged(source.write('a.md', note('A')))
    updater.noteDeleted('a.md')
    reject(new Error('gone'))
    await change
    expect(error).not.toHaveBeenCalled()
  })

  it('does not log a read that fails after its note was renamed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source, updater, indexed } = setup()
    const { promise, reject } = Promise.withResolvers<string>()
    vi.spyOn(source, 'read').mockReturnValueOnce(promise)
    const change = updater.noteChanged(source.write('a.md', note('A')))
    await updater.noteRenamed(source.write('b.md', note('A')), 'a.md')
    reject(new Error('gone'))
    await change
    expect(error).not.toHaveBeenCalled()
    expect(indexed()).toEqual(['b.md: A'])
  })

  it('does not read again when a note renamed onto a pending read is renamed again', async () => {
    const { source, updater, indexed } = setup({ 'a.md': 'Moved' })
    await updater.build()
    const release = source.hold('b.md')
    const stale = updater.noteChanged(source.write('b.md', note('Stale')))
    await updater.noteRenamed(source.write('b.md', note('Moved')), 'a.md')
    await updater.noteRenamed(source.write('c.md', note('Moved')), 'b.md')
    release()
    await stale
    expect(['a.md', 'b.md', 'c.md'].map((path) => source.readCount(path))).toEqual([1, 1, 0])
    expect(indexed()).toEqual(['c.md: Moved'])
  })

  it('logs a failed read and goes on with the other notes', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source, updater, indexed } = setup({ 'a.md': 'A', 'b.md': 'B' })
    vi.spyOn(source, 'read').mockRejectedValueOnce(new Error('disk'))
    await updater.build()
    expect(error).toHaveBeenCalledOnce()
    expect(indexed()).toEqual(['b.md: B'])
  })
})
