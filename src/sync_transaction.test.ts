import { EditorState, Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { SYNC_ANNOTATION, syncTransaction } from './sync_transaction.js'

const NOTE = '# Trip\n- [ ] Passport ^ci-a\n- [ ] Charger ^ci-b'
const EDITS = [
  { line: 1, from: 3, to: 4, state: 'x' },
  { line: 2, from: 3, to: 4, state: '🔥' },
]

function stateWithCursor(anchor: number): EditorState {
  return EditorState.create({ doc: NOTE, selection: { anchor } })
}

describe('syncTransaction', () => {
  it('replaces the states', () => {
    expect(syncTransaction(stateWithCursor(0), EDITS).newDoc.toString()).toBe(
      '# Trip\n- [x] Passport ^ci-a\n- [🔥] Charger ^ci-b',
    )
  })

  it('stays out of the undo history and is marked as a sync', () => {
    const transaction = syncTransaction(stateWithCursor(0), EDITS)

    expect(transaction.annotation(Transaction.addToHistory)).toBe(false)
    expect(transaction.annotation(SYNC_ANNOTATION)).toEqual([1, 2])
  })

  it('keeps the cursor at the same text', () => {
    for (const text of ['Trip', 'Passport', 'Charger']) {
      const { state } = syncTransaction(stateWithCursor(NOTE.indexOf(text)), EDITS)

      expect(state.selection.main.head).toBe(state.doc.toString().indexOf(text))
    }
  })

  it('does not scroll', () => {
    expect(syncTransaction(stateWithCursor(0), EDITS).scrollIntoView).toBe(false)
  })
})
