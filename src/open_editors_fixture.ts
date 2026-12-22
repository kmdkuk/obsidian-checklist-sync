// Stands in for Obsidian's editors, shared by several test files. The states, the transactions and
// the undo history are real.
import { history, redo, undo } from '@codemirror/commands'
import { type ChangeSpec, EditorSelection, EditorState, type Transaction } from '@codemirror/state'
import type { EditorNote } from './editor_entry.js'
import { enterBeforeId } from './enter_before_id.js'
import { type EditorHandle, OpenEditors } from './open_editors.js'
import { withState } from './state_edit_fixture.js'

/** Stands in for an `EditorView`, which needs a DOM. */
export class FakeView implements EditorHandle {
  state: EditorState
  note: Omit<EditorNote, 'file'>
  /** The last transaction, if any. */
  last: Transaction | undefined
  private readonly editors: OpenEditors

  constructor(editors: OpenEditors, text: string, path: string) {
    this.editors = editors
    this.state = EditorState.create({ doc: text, extensions: [history(), enterBeforeId] })
    this.note = { path, isEditing: true }
  }

  get text(): string {
    return this.state.doc.toString()
  }

  /** The text with `|` at the cursor. */
  get textWithCursor(): string {
    const { head } = this.state.selection.main
    return `${this.text.slice(0, head)}|${this.text.slice(head)}`
  }

  dispatch(transaction: Transaction): void {
    this.state = transaction.state
    this.last = transaction
    this.editors.updated(this, {
      changes: transaction.changes,
      docChanged: transaction.docChanged,
      startState: transaction.startState,
      state: transaction.state,
      transactions: [transaction],
    })
  }

  edit(changes: ChangeSpec, userEvent = 'input'): Transaction {
    const transaction = this.state.update({ changes, userEvent })
    this.dispatch(transaction)
    return transaction
  }

  /** Set the state character of a line. */
  setState(line: number, state: string): Transaction {
    const from = this.state.doc.line(line + 1).from + '- ['.length
    return this.edit({ from, to: from + 1, insert: state })
  }

  /** Put the cursor right behind the first occurrence of a text. */
  cursorAfter(text: string): void {
    const anchor = this.text.indexOf(text) + text.length
    this.dispatch(this.state.update({ selection: { anchor } }))
  }

  /** Replace the first occurrence of a text, as typing over it does. */
  replace(old: string, insert: string): void {
    const from = this.text.indexOf(old)
    const changes = { from, to: from + old.length, insert }
    const selection = EditorSelection.cursor(from + insert.length)
    this.dispatch(this.state.update({ changes, selection, userEvent: 'input.type' }))
  }

  type(text: string): void {
    this.dispatch(this.state.update(this.state.replaceSelection(text), { userEvent: 'input.type' }))
  }

  /**
   * Enter in a list item, as Obsidian 1.15 does it: it replaces the character before the cursor by
   * itself and the new line, and removes the space after the cursor. `newLine` is what the new line
   * starts with.
   */
  enter(newLine = '- [ ] '): void {
    this.dispatch(
      this.state.update({
        ...this.enterSpec(newLine),
        userEvent: 'input.type',
        scrollIntoView: true,
      }),
    )
  }

  /** Shift+Enter: the same without a user event, and the space stays. */
  shiftEnter(indent = '      '): void {
    const { head } = this.state.selection.main
    const before = this.text.slice(head - 1, head)
    const changes = { from: head - 1, to: head, insert: `${before}\n${indent}` }
    this.dispatch(this.state.update({ changes, scrollIntoView: true }))
  }

  /**
   * Undo the last edit by the user, and let the editors repair what that broke. Returns the text as
   * CodeMirror left it, before the repair.
   */
  async undo(): Promise<string> {
    undo({ state: this.state, dispatch: (transaction) => this.dispatch(transaction) })
    const plain = this.text
    await Promise.resolve()
    return plain
  }

  async redo(): Promise<string> {
    redo({ state: this.state, dispatch: (transaction) => this.dispatch(transaction) })
    const plain = this.text
    await Promise.resolve()
    return plain
  }

  private enterSpec(newLine: string): { changes: ChangeSpec } {
    const { head } = this.state.selection.main
    const before = this.text.slice(head - 1, head)
    const hasSpace = this.text[head] === ' '
    return {
      changes: [
        { from: head - 1, to: head, insert: `${before}\n${newLine}` },
        ...(hasSpace ? [{ from: head, to: head + 1 }] : []),
      ],
    }
  }
}

/** The open editors of a vault. */
export class Workspace {
  /** Paths the editors reported as edited by the user. */
  readonly edited: string[] = []
  readonly editors: OpenEditors
  private readonly views: FakeView[] = []
  /** Stands in for Obsidian's `TFile`, which stays the same object when it gets a new path. */
  private readonly files = new Map<string, object>()
  private readonly defaultText: string

  constructor(defaultText = '') {
    this.defaultText = defaultText
    this.editors = new OpenEditors(
      (state) => {
        const note = this.views.find((view) => view.state === state)?.note
        return note && { ...note, file: this.fileAt(note.path) }
      },
      (path) => this.edited.push(path),
    )
  }

  open(path = 'a.md', text = this.defaultText): FakeView {
    const view = new FakeView(this.editors, text, path)
    this.views.push(view)
    this.editors.opened(view)
    return view
  }

  /** Give a note another path. Obsidian reports that later, see `OpenEditors.noteMoved`. */
  rename(path: string, newPath: string): void {
    this.files.set(newPath, this.fileAt(path))
    this.files.delete(path)
    for (const view of this.views.filter(({ note }) => note.path === path)) {
      view.note = { ...view.note, path: newPath }
    }
  }

  private fileAt(path: string): object {
    const file = this.files.get(path) ?? {}
    this.files.set(path, file)
    return file
  }

  /** Let sync write a state to a note. */
  sync(path: string, id: string, state: string): boolean {
    return this.editors.write(path, (text) => withState(text, id, state))
  }

  lineTimes(path = 'a.md'): ReadonlyMap<number, number> | undefined {
    return this.editors.read(path)?.lineTimes
  }
}
