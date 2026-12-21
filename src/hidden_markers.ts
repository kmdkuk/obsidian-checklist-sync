import { ITEM_ID_AT_END, parseNote } from './checklist_parser.js'
import { splitNote } from './note_lines.js'

/** A sync marker the Live Preview decoration may hide. Lines and columns are 0-based. */
export type Marker =
  | { readonly kind: 'item-id'; readonly line: number; readonly from: number; readonly to: number }
  | { readonly kind: 'checklist-id'; readonly line: number }

/**
 * Markers of a note that may be hidden, in line order. Only markers the parser accepts are
 * returned, so a broken one stays visible and tells the user something is wrong.
 */
export function findMarkers(markdown: string): readonly Marker[] {
  // This runs on every edit, so notes without sync markers are not parsed.
  if (!markdown.includes('^ci-') && !markdown.includes('^ck-')) {
    return []
  }
  const { checklists, mirrors } = parseNote(markdown)
  const { lines } = splitNote(markdown)
  const taskLines = [
    ...checklists.flatMap(({ items }) => items.filter((item) => item.id !== undefined)),
    ...mirrors,
  ].map(({ range }) => range.start)
  const markers: Marker[] = [
    ...taskLines.flatMap((line) => itemIdMarker(lines[line] ?? '', line) ?? []),
    ...checklists.map(({ idLine }): Marker => ({ kind: 'checklist-id', line: idLine })),
  ]
  // A line holds at most one marker, so keying by line removes duplicates.
  const byLine = new Map(markers.map((marker) => [marker.line, marker]))
  return [...byLine.values()].sort((a, b) => a.line - b.line)
}

/** The markers to hide: all but those on a line with a cursor, which shows its raw text. */
export function markersToHide(
  markers: readonly Marker[],
  cursorLines: ReadonlySet<number>,
): readonly Marker[] {
  return markers.filter(({ line }) => !cursorLines.has(line))
}

/**
 * The range starts at the `^`, not at the whitespace before it: in a task without text that
 * whitespace belongs to the range of Obsidian's checkbox decoration.
 */
function itemIdMarker(text: string, line: number): Marker | undefined {
  const match = ITEM_ID_AT_END.exec(text)
  const id = match?.[1]
  if (!match || id === undefined) {
    return undefined
  }
  const from = text.indexOf('^', match.index)
  return { kind: 'item-id', line, from, to: from + 1 + id.length }
}
