import type { ItemContent, ParseResult } from './checklist_parser.js'

/** One line with an item ID: a list item or a mirror. */
export interface ItemLine {
  /** `ci-...` */
  readonly id: string
  /** 0-based task line. */
  readonly line: number
  readonly content: ItemContent
}

/** Every healthy list item and mirror with an ID, in document order. */
export function itemLines({ checklists, mirrors }: ParseResult): readonly ItemLine[] {
  return [...checklists.flatMap(({ items }) => items), ...mirrors]
    .flatMap(({ id, range, state, text, lines }) =>
      id === undefined ? [] : [{ id, line: range.start, content: { state, text, lines } }],
    )
    .sort((a, b) => a.line - b.line)
}
