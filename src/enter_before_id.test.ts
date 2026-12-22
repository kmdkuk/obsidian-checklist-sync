import { history, undo } from '@codemirror/commands'
import {
  Annotation,
  type ChangeSpec,
  EditorSelection,
  EditorState,
  StateEffect,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { enterBeforeId } from './enter_before_id.js'
import { type FakeView, Workspace } from './open_editors_fixture.js'
import { SYNC_ANNOTATION } from './sync_transaction.js'

const NEXT = '\n- [ ] B ^ci-bbbbbb\n'

/** An editor with a note, where `|` is the cursor. */
function editor(textWithCursor: string): FakeView {
  const view = new Workspace(textWithCursor.replace('|', '')).open()
  const anchor = textWithCursor.indexOf('|')
  view.dispatch(view.state.update({ selection: { anchor } }))
  return view
}

/** The transaction that a note becomes one of after the filter. */
function filtered(text: string, spec: TransactionSpec): Transaction {
  return EditorState.create({ doc: text, extensions: enterBeforeId }).update(spec)
}

describe('Enter before an item ID', () => {
  it.each([
    ['before the space', '- [ ] Buy| ^ci-aaaaaa', '- [ ] Buy ^ci-aaaaaa\n- [ ] |'],
    ['after the space', '- [ ] Buy |^ci-aaaaaa', '- [ ] Buy ^ci-aaaaaa\n- [ ] |'],
    ['between two spaces', '- [ ] Buy | ^ci-aaaaaa', '- [ ] Buy  ^ci-aaaaaa\n- [ ] |'],
    ['in an item without text', '- [ ] | ^ci-aaaaaa', '- [ ]  ^ci-aaaaaa\n- [ ] |'],
  ])('keeps the ID on its item, with the cursor %s', async (_, before, after) => {
    const view = editor(before + NEXT)
    const withoutCursor = view.text
    view.enter()
    expect(view.textWithCursor).toBe(after + NEXT)

    view.type('Milk')
    expect(view.textWithCursor).toBe(after.replace('|', 'Milk|') + NEXT)

    await view.undo()
    expect(view.text).toBe(withoutCursor)
    await view.redo()
    expect(view.text).toBe(after.replace('|', 'Milk') + NEXT)
  })

  it('works on the last line of a note', () => {
    const view = editor('- [ ] Buy| ^ci-aaaaaa')
    view.enter()

    expect(view.textWithCursor).toBe('- [ ] Buy ^ci-aaaaaa\n- [ ] |')
  })

  it('keeps the new numbers of the lines below', () => {
    const text = '1. [x] Buy ^ci-aaaaaa\n2. [ ] B ^ci-bbbbbb'
    // As Obsidian does it, in one transaction.
    const changes = [
      { from: 9, to: 11, insert: 'y\n2. [ ] ' },
      { from: 22, to: 25, insert: '3. ' },
    ]
    const tr = filtered(text, { changes, selection: { anchor: 18 }, userEvent: 'input.type' })

    expect(tr.newDoc.toString()).toBe('1. [x] Buy ^ci-aaaaaa\n2. [ ] \n3. [ ] B ^ci-bbbbbb')
    expect(tr.newSelection.main.head).toBe('1. [x] Buy ^ci-aaaaaa\n2. [ ] '.length)
  })

  it('removes the selected text, but not the ID', () => {
    const text = '- [ ] Buy milk ^ci-aaaaaa'
    for (const to of [14, 15]) {
      const changes = { from: 9, to, insert: '\n' }
      const tr = filtered(text, { changes, selection: { anchor: 10 }, userEvent: 'input' })

      expect(tr.newDoc.toString()).toBe('- [ ] Buy ^ci-aaaaaa\n')
      expect(tr.newSelection.main.head).toBe('- [ ] Buy ^ci-aaaaaa\n'.length)
    }
  })

  it('only moves the text, and loses none of it', () => {
    const text = '- [ ] Buy ^ci-aaaaaa\n  note'
    const inserted = '\n- [ ] more text'
    const tr = filtered(text, {
      changes: { from: 9, insert: inserted },
      userEvent: 'input.type',
    })

    expect(tr.newDoc.toString()).toBe(`- [ ] Buy ^ci-aaaaaa${inserted}\n  note`)
  })

  it('moves the line breaks of several cursors', () => {
    const line = '- [ ] Buy ^ci-aaaaaa'
    const state = EditorState.create({
      doc: `${line}\n${line}`,
      selection: EditorSelection.create([
        EditorSelection.cursor(9),
        EditorSelection.cursor(9 + line.length + 1),
      ]),
      extensions: [enterBeforeId, EditorState.allowMultipleSelections.of(true)],
    })
    const tr = state.update(state.replaceSelection('\n'), { userEvent: 'input.type' })

    expect(tr.newDoc.toString()).toBe(`${line}\n\n${line}\n`)
    expect(tr.newSelection.ranges.map(({ head }) => head)).toEqual([
      line.length + 1,
      2 * line.length + 3,
    ])
  })

  it('keeps several cursors on one line apart', () => {
    const line = '- [ ] A   ^ci-aaaaaa'
    const state = EditorState.create({
      doc: line,
      selection: EditorSelection.create([EditorSelection.cursor(7), EditorSelection.cursor(9)]),
      extensions: [enterBeforeId, EditorState.allowMultipleSelections.of(true)],
    })
    const tr = state.update(state.replaceSelection('\n- '), { userEvent: 'input.type' })

    expect(tr.newDoc.toString()).toBe(`${line}\n- \n- `)
    expect(tr.newSelection.ranges.map(({ head }) => head)).toEqual([
      line.length + 3,
      line.length + 6,
    ])
  })

  it('takes only spaces and tabs for whitespace', () => {
    const wide = '\u3000'
    const selected = filtered(`- [ ] A${wide} ^ci-aaaaaa`, {
      changes: { from: 6, to: 8, insert: '\n' },
      userEvent: 'input',
    })
    expect(selected.newDoc.toString()).toBe('- [ ]  ^ci-aaaaaa\n')

    const before = filtered(`- [ ] A${wide} ^ci-aaaaaa`, {
      changes: { from: 7, insert: '\n' },
      userEvent: 'input.type',
    })
    expect(before.newDoc.toString()).toBe(`- [ ] A\n${wide} ^ci-aaaaaa`)
  })

  it('keeps the annotations, the effects and the scrolling', () => {
    const annotation = Annotation.define<number>()
    const effect = StateEffect.define<number>()
    const tr = filtered('- [ ] Buy ^ci-aaaaaa', {
      changes: { from: 9, insert: '\n' },
      userEvent: 'input.type',
      annotations: annotation.of(1),
      effects: effect.of(2),
      scrollIntoView: true,
    })

    expect(tr.newDoc.toString()).toBe('- [ ] Buy ^ci-aaaaaa\n')
    expect(tr.isUserEvent('input.type')).toBe(true)
    expect(tr.annotation(annotation)).toBe(1)
    expect(tr.effects.map(({ value }) => value as unknown)).toEqual([2])
    expect(tr.scrollIntoView).toBe(true)
  })
})

describe('Shift+Enter before an item ID', () => {
  it('starts a line that belongs to the item', () => {
    const view = editor(`- [ ] Buy| ^ci-aaaaaa${NEXT}`)
    view.shiftEnter()
    view.type('note')

    expect(view.textWithCursor).toBe(`- [ ] Buy ^ci-aaaaaa\n      note|${NEXT}`)
  })

  it.each([14, 15])('removes the selected text up to position %i, but not the ID', (to) => {
    const state = EditorState.create({
      doc: '- [ ] Buy milk ^ci-aaaaaa',
      selection: { anchor: 9, head: 14 },
      extensions: enterBeforeId,
    })
    const tr = state.update({ changes: { from: 9, to, insert: '\n      ' } })

    expect(tr.newDoc.toString()).toBe('- [ ] Buy ^ci-aaaaaa\n      ')
  })

  it('moves nothing but a line break and the indent if there is no user event', () => {
    for (const changes of [
      { from: 9, insert: '\ntext' },
      { from: 9, insert: '\n\n' },
      { from: 8, to: 9, insert: '\n' },
    ]) {
      const text = '- [ ] Buy ^ci-aaaaaa'

      expect(filtered(text, { changes }).newDoc.toString()).toBe(
        EditorState.create({ doc: text }).update({ changes }).newDoc.toString(),
      )
    }
  })
})

describe('a line break that stays where it is', () => {
  it.each([
    ['in the middle of the text', '- [ ] Bu|y ^ci-aaaaaa'],
    ['before the text', '- [ ] |Buy ^ci-aaaaaa'],
    ['in the checkbox', '- [| ]  ^ci-aaaaaa'],
    ['behind the ID', '- [ ] Buy ^ci-aaaaaa|'],
    ['in a task without an ID', '- [ ] Buy|'],
    ['before a block ID of the user', '- [ ] Buy| ^todo'],
    ['before an invalid ID', '- [ ] Buy| ^ci-a_'],
    ['before an ID on a line without a checkbox', '- Buy| ^ci-aaaaaa'],
    ['in a code block', '```\n- [ ] Buy| ^ci-aaaaaa\n```'],
  ])('%s', (_, text) => {
    const view = editor(text)
    view.type('\n')

    expect(view.textWithCursor).toBe(text.replace('|', '\n|'))
  })

  const change: ChangeSpec = { from: 9, insert: '\n' }
  it.each<[string, TransactionSpec]>([
    ['pasted', { changes: change, userEvent: 'input.paste' }],
    ['dropped', { changes: change, userEvent: 'input.drop' }],
    ['of a note being loaded', { changes: change, userEvent: 'set' }],
    ['written by sync', { changes: change, annotations: SYNC_ANNOTATION.of([0]) }],
    [
      'between two selected lines',
      { changes: { from: 9, to: 30, insert: '\n' }, userEvent: 'input' },
    ],
  ])('%s', (_, spec) => {
    const text = '- [ ] Buy ^ci-aaaaaa\n- [ ] Buy ^ci-aaaaaa'

    expect(filtered(text, spec).newDoc.toString()).toBe(
      EditorState.create({ doc: text })
        .update({ changes: spec.changes ?? [] })
        .newDoc.toString(),
    )
  })

  it('by undo and redo', () => {
    // Without the filter when the break was typed, as if the plugin was turned on later.
    const plain = EditorState.create({ doc: '- [ ] Bu\n ^ci-aaaaaa', extensions: history() })
    const joined = plain.update({ changes: { from: 8, to: 9 }, userEvent: 'delete' }).state
    let state = joined.update({ effects: StateEffect.appendConfig.of(enterBeforeId) }).state
    undo({ state, dispatch: (tr) => (state = tr.state) })

    expect(state.doc.toString()).toBe('- [ ] Bu\n ^ci-aaaaaa')
  })
})
