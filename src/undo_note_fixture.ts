// A note whose user undoes edits around writes by sync, for the tests of the undo repair.
import { vi } from 'vitest'
import { type FakeView, Workspace } from './open_editors_fixture.js'

/** A note open in one or two panes, which Obsidian keeps the same. */
export class Note {
  readonly view: FakeView
  private readonly workspace: Workspace
  private readonly other: FakeView | undefined

  constructor(text: string, panes: number) {
    this.workspace = new Workspace(text)
    this.view = this.workspace.open()
    this.other = panes === 2 ? this.workspace.open() : undefined
  }

  /** The text, which is the same in every pane. */
  get text(): string {
    if (this.other && this.other.text !== this.view.text) {
      throw new Error(`The panes differ:\n${this.view.text}\n---\n${this.other.text}`)
    }
    return this.view.text
  }

  /** An edit by the user, long enough after the one before to be an undo step of its own. */
  user(edit: (view: FakeView) => void): void {
    vi.advanceTimersByTime(5000)
    edit(this.view)
    this.copy()
  }

  /** Let sync replace a part of the note. */
  sync(old: string, text: string): void {
    this.workspace.editors.write('a.md', (note) => {
      if (!note.includes(old)) {
        throw new Error(`"${old}" is not in the note:\n${note}`)
      }
      return note.replace(old, () => text)
    })
  }

  async undo(): Promise<string> {
    await this.view.undo()
    this.copy()
    return this.text
  }

  async redo(): Promise<string> {
    await this.view.redo()
    this.copy()
    return this.text
  }

  /** What Obsidian does about 10 ms after a change in one pane. */
  private copy(): void {
    if (this.other && this.other.text !== this.view.text) {
      this.other.edit({ from: 0, to: this.other.text.length, insert: this.view.text }, 'set')
    }
  }
}

export function insertAt(pos: number, insert: string): (view: FakeView) => void {
  return (view) => void view.edit({ from: pos, insert }, 'input.type')
}
