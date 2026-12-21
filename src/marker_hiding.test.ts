import {
  EditorSelection,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
} from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { markerHiding } from './marker_hiding.js'

const NOTE = [
  '# Synced',
  '- [ ] Passport ^ci-p3x7ka',
  '- [x] Charger ^ci-x9a0de',
  '',
  '^ck-k7f2m9qa',
  '',
  '- [ ] Own block ^myblock',
].join('\n')

const ALL_MARKERS = ['^ci-p3x7ka', '^ci-x9a0de', '^ck-k7f2m9qa']

const setLivePreview = StateEffect.define<boolean>()

function createState(
  options: { livePreview?: boolean; selection?: EditorSelection; extensions?: Extension } = {},
): EditorState {
  const { livePreview = true, selection, extensions = [] } = options
  const livePreviewField = StateField.define<boolean>({
    create: () => livePreview,
    update: (value, tr) => tr.effects.find((effect) => effect.is(setLivePreview))?.value ?? value,
  })
  return EditorState.create({
    doc: NOTE,
    ...(selection && { selection }),
    extensions: [livePreviewField, markerHiding((s) => s.field(livePreviewField)), extensions],
  })
}

/** The text each decoration replaces, in document order. */
function hiddenTexts(state: EditorState): string[] {
  const texts: string[] = []
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === 'function') {
      throw new TypeError('Expected a decoration set')
    }
    for (const cursor = set.iter(); cursor.value; cursor.next()) {
      texts.push(state.sliceDoc(cursor.from, cursor.to))
    }
  }
  return texts
}

function cursorOn(line: number): EditorSelection {
  const offset = NOTE.split('\n').slice(0, line).join('\n').length
  return EditorSelection.single(line === 0 ? 0 : offset + 1)
}

describe('markerHiding', () => {
  it('hides the item IDs and the checklist ID line in Live Preview', () => {
    expect(hiddenTexts(createState())).toEqual(ALL_MARKERS)
  })

  it('shows the ID of the item line with the cursor', () => {
    const state = createState({ selection: cursorOn(1) })

    expect(hiddenTexts(state)).toEqual(['^ci-x9a0de', '^ck-k7f2m9qa'])
  })

  it('shows the checklist ID line with the cursor', () => {
    const state = createState({ selection: cursorOn(4) })

    expect(hiddenTexts(state)).toEqual(['^ci-p3x7ka', '^ci-x9a0de'])
  })

  it('updates when only the cursor moves', () => {
    const state = createState().update({ selection: cursorOn(2) }).state

    expect(hiddenTexts(state)).toEqual(['^ci-p3x7ka', '^ck-k7f2m9qa'])
  })

  it('shows the raw text of every line of a selection', () => {
    const selection = EditorSelection.single(cursorOn(1).main.head, cursorOn(2).main.head)

    expect(hiddenTexts(createState({ selection }))).toEqual(['^ck-k7f2m9qa'])
  })

  it('counts the line where a selection ends at column 0', () => {
    const selection = EditorSelection.single(cursorOn(1).main.head, NOTE.indexOf('- [x]'))

    expect(hiddenTexts(createState({ selection }))).toEqual(['^ck-k7f2m9qa'])
  })

  it('shows the raw text of every cursor line', () => {
    const selection = EditorSelection.create([cursorOn(1).main, cursorOn(4).main])
    const extensions = EditorState.allowMultipleSelections.of(true)

    expect(hiddenTexts(createState({ selection, extensions }))).toEqual(['^ci-x9a0de'])
  })

  it('hides nothing in Source mode', () => {
    expect(hiddenTexts(createState({ livePreview: false }))).toEqual([])
  })

  it('follows a Live Preview toggle without a document change', () => {
    const source = createState().update({ effects: setLivePreview.of(false) }).state
    const preview = source.update({ effects: setLivePreview.of(true) }).state

    expect(hiddenTexts(source)).toEqual([])
    expect(hiddenTexts(preview)).toEqual(ALL_MARKERS)
  })

  it('moves the decorations with an edit on another line', () => {
    const state = createState().update({ changes: { from: 0, insert: 'New\n\n' } }).state

    expect(hiddenTexts(state)).toEqual(ALL_MARKERS)
  })

  it('shows an ID that an edit breaks and hides it again once fixed', () => {
    const at = NOTE.indexOf('p3x7ka') + 1
    const broken = createState().update({ changes: { from: at, insert: '_' } }).state
    const fixed = broken.update({ changes: { from: at, to: at + 1 } }).state

    // The broken ID disables its whole copy.
    expect(hiddenTexts(broken)).toEqual([])
    expect(hiddenTexts(fixed)).toEqual(ALL_MARKERS)
  })

  it('uses the edited text when switching from Source mode to Live Preview', () => {
    const edited = createState({ livePreview: false }).update({
      changes: { from: 0, insert: 'New\n\n' },
    }).state
    const preview = edited.update({ effects: setLivePreview.of(true) }).state

    expect(hiddenTexts(preview)).toEqual(ALL_MARKERS)
  })
})
