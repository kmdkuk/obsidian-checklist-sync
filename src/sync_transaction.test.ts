import { ChangeSet, EditorState, Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { repairTransaction, SYNC_ANNOTATION, syncTextTransaction } from './sync_transaction.js'

const NOTE = '# Trip\n- [ ] Passport ^ci-a\n- [ ] Charger ^ci-b'
const STATES = [NOTE.indexOf('[') + 1, NOTE.lastIndexOf('[') + 1] as const
const CHANGES = ChangeSet.of(
  [
    { from: STATES[0], to: STATES[0] + 1, insert: 'x' },
    { from: STATES[1], to: STATES[1] + 1, insert: '🔥' },
  ],
  NOTE.length,
)

function stateWithCursor(anchor: number): EditorState {
  return EditorState.create({ doc: NOTE, selection: { anchor } })
}

describe('repairTransaction', () => {
  it('applies the changes', () => {
    expect(repairTransaction(stateWithCursor(0), CHANGES).newDoc.toString()).toBe(
      '# Trip\n- [x] Passport ^ci-a\n- [🔥] Charger ^ci-b',
    )
  })

  it('stays out of the undo history and is marked as a write by sync without new lines', () => {
    const transaction = repairTransaction(stateWithCursor(0), CHANGES)

    expect(transaction.annotation(Transaction.addToHistory)).toBe(false)
    expect(transaction.annotation(SYNC_ANNOTATION)).toEqual([])
  })

  it('keeps the cursor at the same text', () => {
    for (const text of ['Trip', 'Passport', 'Charger']) {
      const { state } = repairTransaction(stateWithCursor(NOTE.indexOf(text)), CHANGES)

      expect(state.selection.main.head).toBe(state.doc.toString().indexOf(text))
    }
  })

  it('does not scroll', () => {
    expect(repairTransaction(stateWithCursor(0), CHANGES).scrollIntoView).toBe(false)
  })
})

describe('syncTextTransaction', () => {
  it('replaces only what differs, outside the undo history', () => {
    const text = NOTE.replace('[ ] Charger', '[x] Charger').concat('\n- [ ] New ^ci-c')
    const transaction = syncTextTransaction(stateWithCursor(0), text)

    expect(transaction?.newDoc.toString()).toBe(text)
    expect(transaction?.annotation(Transaction.addToHistory)).toBe(false)
    expect(transaction?.annotation(SYNC_ANNOTATION)).toEqual([2, 3])
  })

  it('keeps the cursor before an ID that is added at the end of its line', () => {
    const doc = '- [ ] Adapter'
    const state = EditorState.create({ doc, selection: { anchor: doc.length } })
    const transaction = syncTextTransaction(state, '- [ ] Adapter ^ci-k2d9wr')

    expect(transaction?.state.selection.main.head).toBe(doc.length)
  })

  it('returns nothing if the text is the same', () => {
    expect(syncTextTransaction(stateWithCursor(0), NOTE)).toBeUndefined()
  })
})
