import { type ItemContent, type ParseResult, parseNote } from './checklist_parser.js'
import { classifyLines, joinNote, splitNote } from './note_lines.js'

/** One line with an item ID: a list item or a mirror. */
export interface ItemLine {
  /** `ci-...` */
  readonly id: string
  /** 0-based task line. */
  readonly line: number
  readonly content: ItemContent
}

/** Replace the state character of a task line. */
export interface StateEdit {
  /** 0-based line number. */
  readonly line: number
  /** UTF-16 offsets in the line, `to` exclusive. */
  readonly from: number
  readonly to: number
  readonly state: string
}

/** Every healthy list item and mirror with an ID, in document order. */
export function itemLines({ checklists, mirrors }: ParseResult): readonly ItemLine[] {
  return [...checklists.flatMap(({ items }) => items), ...mirrors]
    .flatMap(({ id, range, state, text, lines }) =>
      id === undefined ? [] : [{ id, line: range.start, content: { state, text, lines } }],
    )
    .sort((a, b) => a.line - b.line)
}

/** The states of each item's healthy occurrences, in document order. */
export function statesById(
  occurrences: ReadonlyArray<{ readonly id: string; readonly state: string }>,
): ReadonlyMap<string, readonly string[]> {
  const states = new Map<string, string[]>()
  for (const { id, state } of occurrences) {
    const known = states.get(id)
    if (known) {
      known.push(state)
    } else {
      states.set(id, [state])
    }
  }
  return states
}

/**
 * Edits, in line order, that set every healthy occurrence of the given item IDs to the given
 * state. Copies and mirrors with diagnostics are left alone.
 *
 * `readStates` holds the states (see `statesById`) of an earlier text of the note. An occurrence
 * that has another state than at that time is a newer edit and is left alone. So are all occurrences
 * of an item that had more or fewer of them, because then it is not known which one is which.
 */
export function stateEdits(
  markdown: string,
  states: ReadonlyMap<string, string>,
  readStates?: ReadonlyMap<string, readonly string[]>,
): readonly StateEdit[] {
  const classified = classifyLines(splitNote(markdown).lines)
  const items = itemLines(parseNote(markdown))
  const currentStates = statesById(items.map(({ id, content }) => ({ id, state: content.state })))
  const expected = readStates ?? currentStates
  const seen = new Map<string, number>()
  return items.flatMap(({ id, line, content }): StateEdit[] => {
    const nth = seen.get(id) ?? 0
    seen.set(id, nth + 1)
    const state = states.get(id)
    const task = classified[line]
    if (
      state === undefined ||
      state === content.state ||
      task?.kind !== 'task' ||
      expected.get(id)?.length !== currentStates.get(id)?.length ||
      expected.get(id)?.[nth] !== content.state
    ) {
      return []
    }
    const from = task.indent.length + task.marker.length + task.markerSpace.length + '['.length
    return [{ line, from, to: from + task.state.length, state }]
  })
}

/** Apply the edits. Everything else, including line endings, stays as it is. */
export function applyStateEdits(markdown: string, edits: readonly StateEdit[]): string {
  if (edits.length === 0) {
    return markdown
  }
  const { lines, eols } = splitNote(markdown)
  const byLine = new Map(edits.map((edit) => [edit.line, edit]))
  return joinNote({
    lines: lines.map((text, i) => {
      const edit = byLine.get(i)
      return edit ? text.slice(0, edit.from) + edit.state + text.slice(edit.to) : text
    }),
    eols,
  })
}
