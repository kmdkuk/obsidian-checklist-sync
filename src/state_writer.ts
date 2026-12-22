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

/**
 * Edits, in line order, that set every healthy occurrence of the given item IDs to the given
 * state. Copies and mirrors with diagnostics are left alone, and so are occurrences for which
 * `mayReplace` returns false for their current state.
 */
export function stateEdits(
  markdown: string,
  states: ReadonlyMap<string, string>,
  mayReplace: (itemId: string, state: string) => boolean = () => true,
): readonly StateEdit[] {
  const classified = classifyLines(splitNote(markdown).lines)
  return itemLines(parseNote(markdown)).flatMap(({ id, line, content }): StateEdit[] => {
    const state = states.get(id)
    const task = classified[line]
    if (
      state === undefined ||
      state === content.state ||
      task?.kind !== 'task' ||
      !mayReplace(id, content.state)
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
