import type { BodyLine, ItemContent } from './checklist_parser.js'
import { type ClassifiedLine, HEADING_TEXT, indentWidth, lineDepths } from './note_lines.js'

/** How the list items at one depth are marked. */
export type MarkerStyle =
  | { readonly kind: 'bullet'; readonly char: string }
  | { readonly kind: 'ordered'; readonly start: number; readonly delimiter: string }

/** The formatting of one list, which a write keeps. Index = depth. */
export interface ListFormat {
  readonly indents: readonly string[]
  readonly markers: ReadonlyArray<MarkerStyle | undefined>
  /** Added to the indent for each depth the list does not have. */
  readonly unit: string
}

/** Gives the marker for each line of one list, from top to bottom. */
export interface MarkerWriter {
  /** Call for every line, so that numbering restarts below it. */
  readonly enter: (depth: number) => void
  /** Marker of the next list item at `depth`. */
  readonly next: (depth: number) => string
}

/** Obsidian's default is to indent with tabs. */
const DEFAULT_UNIT = '\t'
const DEFAULT_MARKER: MarkerStyle = { kind: 'bullet', char: '-' }
const HEADING_SAFE_WIDTH = 4

/** The indent of the first nested list item in the note, or a tab. */
export function noteIndentUnit(classified: readonly ClassifiedLine[]): string {
  let followsTopLevel = false
  for (const line of classified) {
    if (line.kind === 'task' || line.kind === 'list-item') {
      if (followsTopLevel && line.indent !== '') {
        return line.indent
      }
      followsTopLevel = line.indent === ''
    } else if (line.kind !== 'indented') {
      followsTopLevel = false
    }
  }
  return DEFAULT_UNIT
}

/** Read the formatting of a list. `noteUnit` is used when the list has no nested item. */
export function listFormat(list: readonly ClassifiedLine[], noteUnit: string): ListFormat {
  const foundIndents: string[] = []
  const markers: MarkerStyle[] = []
  const depths = lineDepths(list)
  for (const [i, line] of list.entries()) {
    const depth = depths[i] ?? 0
    // A list item is at most one level deeper than those before it, so there are no gaps.
    if ((line.kind === 'task' || line.kind === 'list-item') && depth === markers.length) {
      foundIndents.push(line.indent)
      markers.push(markerStyle(line.marker))
    }
  }
  const [top = '', nested] = foundIndents
  const unit =
    nested !== undefined && isDeeper(nested, top)
      ? (indentAfter(nested, top) ?? noteUnit)
      : noteUnit
  const indents: string[] = []
  for (const found of foundIndents) {
    const outer = indents[indents.length - 1]
    // In a list with mixed indents, the first indent of a depth may not be deeper than the one
    // chosen for the depth above. Using it would lose the nesting.
    indents.push(outer === undefined || isDeeper(found, outer) ? found : outer + unit)
  }
  return { indents, markers, unit }
}

/** Leading whitespace for a line at `depth`. */
export function indentAt({ indents, unit }: ListFormat, depth: number): string {
  const known = indents[depth]
  if (known !== undefined) {
    return known
  }
  return (indents[indents.length - 1] ?? '') + unit.repeat(depth - Math.max(indents.length - 1, 0))
}

/** The part of `indent` after `outer`, or undefined if it does not continue `outer`. */
export function indentAfter(indent: string, outer: string): string | undefined {
  return indent.startsWith(outer) && indent !== outer ? indent.slice(outer.length) : undefined
}

/** Read the style of a marker such as `-` or `3.`. */
export function markerStyle(marker: string): MarkerStyle {
  const start = Number.parseInt(marker, 10)
  return Number.isNaN(start)
    ? { kind: 'bullet', char: marker }
    : { kind: 'ordered', start, delimiter: marker.slice(-1) }
}

/**
 * Number the items of one list. The top level starts at the list's first number; nested levels
 * start at 1 and restart below every shallower line.
 */
export function markerWriter(markers: ListFormat['markers']): MarkerWriter {
  const lastStyle = markers[markers.length - 1] ?? DEFAULT_MARKER
  const nextNumbers: number[] = []
  return {
    enter(depth) {
      nextNumbers.length = Math.min(nextNumbers.length, depth + 1)
    },
    next(depth) {
      const style = markers[depth] ?? lastStyle
      if (style.kind === 'bullet') {
        return style.char
      }
      const number = nextNumbers[depth] ?? (depth === 0 ? style.start : 1)
      nextNumbers[depth] = number + 1
      return `${number}${style.delimiter}`
    },
  }
}

/** Write a task line. `prefix` is everything before `[`. */
export function taskLine(
  prefix: string,
  { state, text }: Pick<ItemContent, 'state' | 'text'>,
  id: string | undefined,
): string {
  const textPart = text === '' ? '' : ` ${text}`
  const idPart = id === undefined ? '' : ` ^${id}`
  return `${prefix}[${state}]${textPart}${idPart}`
}

/**
 * Depth in the list for a line that belongs to an item at `itemDepth`. An indented line without
 * an indent would end the list, so it is at least at depth 1.
 */
export function bodyDepth({ kind, depth }: BodyLine, itemDepth: number): number {
  return Math.max(itemDepth + depth, kind === 'text' ? 1 : 0)
}

/** Write a line without a checkbox at `depth` in the list. */
export function bodyLine(
  { kind, text }: BodyLine,
  depth: number,
  indent: string,
  markers: MarkerWriter,
): string {
  markers.enter(depth)
  if (kind === 'bullet') {
    const marker = markers.next(depth)
    return text === '' ? indent + marker : `${indent}${marker} ${text}`
  }
  // With less than 4 columns of indent, `# text` would be a heading and end the list.
  const missing = HEADING_TEXT.test(text) ? HEADING_SAFE_WIDTH - indentWidth(indent) : 0
  return indent + ' '.repeat(Math.max(missing, 0)) + text
}

function isDeeper(indent: string, outer: string): boolean {
  return indentWidth(indent) > indentWidth(outer)
}
