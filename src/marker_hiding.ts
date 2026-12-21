import { type EditorState, type Extension, type Range, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import { findMarkers, type Marker, markersToHide } from './hidden_markers.js'

type HidingState =
  | { readonly kind: 'off' }
  | {
      readonly kind: 'on'
      readonly markers: readonly Marker[]
      readonly decorations: DecorationSet
    }

const OFF: HidingState = { kind: 'off' }
// Inline, not block: a block replacement would keep the cursor from reaching a `^ck-` line.
const HIDE = Decoration.replace({})

/**
 * Editor extension that hides sync markers on lines without a cursor in Live Preview.
 * `isLivePreview` is injected so that this module does not import `obsidian`.
 */
export function markerHiding(isLivePreview: (state: EditorState) => boolean): Extension {
  return StateField.define<HidingState>({
    create: (state) => (isLivePreview(state) ? parse(state) : OFF),
    update(value, tr) {
      if (!isLivePreview(tr.state)) {
        return OFF
      }
      if (value.kind === 'off' || tr.docChanged) {
        return parse(tr.state)
      }
      if (tr.selection && value.markers.length > 0) {
        return decorate(tr.state, value.markers)
      }
      return value
    },
    provide: (field) =>
      EditorView.decorations.from(field, (value) =>
        value.kind === 'on' ? value.decorations : Decoration.none,
      ),
  })
}

function parse(state: EditorState): HidingState {
  return decorate(state, findMarkers(state.doc.toString()))
}

function decorate(state: EditorState, markers: readonly Marker[]): HidingState {
  const ranges = markersToHide(markers, cursorLines(state)).flatMap(
    (marker): Range<Decoration> | [] => {
      const line = state.doc.line(marker.line + 1)
      if (marker.kind === 'item-id') {
        return HIDE.range(line.from + marker.from, line.from + marker.to)
      }
      return line.length > 0 ? HIDE.range(line.from, line.to) : []
    },
  )
  return { kind: 'on', markers, decorations: Decoration.set(ranges, true) }
}

/** 0-based numbers of every line a selection touches. */
function cursorLines({ doc, selection }: EditorState): ReadonlySet<number> {
  const lines = new Set<number>()
  for (const { from, to } of selection.ranges) {
    const last = doc.lineAt(to).number
    for (let number = doc.lineAt(from).number; number <= last; number++) {
      lines.add(number - 1)
    }
  }
  return lines
}
