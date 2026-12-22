import { compareCodePoints } from './checklist_index.js'
import type { ItemContent } from './checklist_parser.js'
import { contentAt, type ItemBody, type Place, sameBody, sameLines } from './content_equality.js'

/** Where and when something was edited. It decides which of several changes wins. */
export interface EditPosition {
  readonly path: string
  /** 0-based first line. */
  readonly line: number
  /** When it was last edited, in ms: the time of its lines if known, else of the note. */
  readonly time: number
}

/** The change that wins. */
export interface NewestChange<T extends EditPosition> {
  readonly winner: T
  /**
   * The note where another occurrence was changed differently at the same time, so that the choice
   * is a guess the user should know about.
   */
  readonly ambiguousIn?: string
}

/** The check state of one occurrence (list item or mirror) of an item. */
export interface StateOccurrence extends EditPosition {
  readonly state: string
  /**
   * The state is not a change: an earlier sync left it there because it could not use or write the
   * line (see behind.ts).
   */
  readonly isBehind?: boolean
}

/** The state every occurrence of an item gets. */
export interface MergedState<T extends StateOccurrence = StateOccurrence> {
  readonly state: string
  /** The occurrence the state comes from. If nothing changed, one of the occurrences. */
  readonly winner: T
  /** See `NewestChange`. */
  readonly ambiguousIn?: string
}

/** The text and lines of one occurrence of an item. */
export interface BodyOccurrence extends EditPosition {
  readonly content: ItemContent
  readonly place: Place
  /** What this occurrence was last in step with, if that is not the base (see behind.ts). */
  readonly own?: ItemContent
}

/** The text and lines every occurrence of an item gets. */
export interface MergedBody {
  readonly body: ItemBody
  /** See `NewestChange`. */
  readonly ambiguousIn?: string
}

/**
 * The newest of several changes, then the one in the path that sorts first, then the higher one.
 * Undefined if there are none.
 */
export function newestChange<T extends EditPosition>(
  changes: readonly T[],
  same: (a: T, b: T) => boolean,
): NewestChange<T> | undefined {
  const [winner] = [...changes].sort(byPriority)
  if (!winner) {
    return undefined
  }
  const { path, time } = winner
  const isAmbiguous = changes.some(
    (other) => other.path === path && other.time === time && !same(other, winner),
  )
  return { winner, ...(isAmbiguous ? { ambiguousIn: path } : {}) }
}

/**
 * Merge the states of all occurrences of one item against the base (ADR 0002, "Conflicts").
 * Changed occurrences win over unchanged ones; among them the newest wins, then the path that
 * sorts first, then the higher line. If nothing changed, the base state stays, also over
 * occurrences that are behind. Without a base every occurrence counts as changed. Returns undefined
 * if there are no occurrences.
 */
export function mergeState<T extends StateOccurrence>(
  base: string | undefined,
  occurrences: readonly T[],
): MergedState<T> | undefined {
  const changed = occurrences.filter(
    ({ state, isBehind }) => base === undefined || (state !== base && isBehind !== true),
  )
  const merged = newestChange(
    changed.length > 0 ? changed : occurrences,
    (a, b) => a.state === b.state,
  )
  if (!merged) {
    return undefined
  }
  return changed.length === 0 && base !== undefined
    ? { state: base, winner: merged.winner }
    : { state: merged.winner.state, ...merged }
}

/**
 * Merge the text and lines of all occurrences of one item by the same rules as `mergeState`.
 * Undefined if there is neither a base nor an occurrence.
 */
export function mergeBody(
  base: ItemContent | undefined,
  occurrences: readonly BodyOccurrence[],
): MergedBody | undefined {
  const changed = occurrences.filter((occurrence) => isBodyChanged(base, occurrence))
  const merged = newestChange(changed, (a, b) => sameBody(a.content, b.content))
  if (!merged) {
    return base && { body: base }
  }
  const { winner, ...rest } = merged
  const { content, own } = winner
  const known = base ?? linesSource(occurrences)
  return {
    body: {
      // A copy that was behind still has old text or lines where the user changed only the other.
      text: base && content.text === own?.text ? base.text : content.text,
      lines: known && keepsLines(known, winner) ? known.lines : content.lines,
    },
    ...rest,
  }
}

/** True if the text or lines differ from the base and from what the occurrence had before. */
export function isBodyChanged(
  base: ItemContent | undefined,
  { content, place, own }: BodyOccurrence,
): boolean {
  const isLike = (other: ItemContent): boolean =>
    content.text === other.text && hasLinesOf(other, content, place)
  return !base || !(isLike(base) || (own && isLike(own)))
}

/** True if the user did not change the lines, so that those in `known` are the ones to keep. */
function keepsLines(known: ItemContent, { content, place, own }: BodyOccurrence): boolean {
  return hasLinesOf(known, content, place) || (own !== undefined && hasLinesOf(own, content, place))
}

/**
 * True if the occurrence has the lines of `known`, as far as its place allows. A mirror may also
 * lack lines: a pasted task line comes without them, and a copy without its `^ck-` line keeps only
 * those above the first one that is not nested. Taking that for a change would remove the lines
 * from every copy.
 */
function hasLinesOf(known: ItemContent, { lines }: ItemContent, place: Place): boolean {
  if (sameLines(lines, contentAt(known, place).lines)) {
    return true
  }
  if (place.kind !== 'mirror') {
    return false
  }
  const end = known.lines.findIndex(({ depth }) => depth < 1)
  const nested = { ...known, lines: end === -1 ? known.lines : known.lines.slice(0, end) }
  return lines.length === 0 || sameLines(lines, contentAt(nested, place).lines)
}

/** Without a base: the newest list item, else the newest mirror that has lines. */
function linesSource(occurrences: readonly BodyOccurrence[]): ItemContent | undefined {
  const newestFirst = [...occurrences].sort(byPriority)
  const source =
    newestFirst.find(({ place }) => place.kind === 'item') ??
    newestFirst.find(({ content }) => content.lines.length > 0)
  return source?.content
}

/** Sorts the change that wins first. */
export function byPriority(a: EditPosition, b: EditPosition): number {
  return b.time - a.time || compareCodePoints(a.path, b.path) || a.line - b.line
}
