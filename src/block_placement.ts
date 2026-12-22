import { classifyLines, lineDepths } from './note_lines.js'

/** Lines of a copy that sync does not move: a mirror, or a task without an ID. */
export interface LocalBlock {
  readonly lines: readonly string[]
  /** It may not go above the segment with this number. */
  readonly after: number
}

/**
 * Put blocks between the segments of a list: its preamble and its items, top to bottom. Each block
 * goes below segment `after`, or further down if it would change the depth of a line below it. The
 * blocks stay in their order. At the end of the list there is always a place.
 */
export function withBlocks(
  segments: ReadonlyArray<readonly string[]>,
  blocks: readonly LocalBlock[],
): readonly string[] {
  const depths = depthsOf(segments.flat())
  let placed = segments.map((segment) => ({ segment, below: [] as readonly string[] }))
  let slot = 0
  for (const { lines, after } of blocks) {
    slot = Math.max(slot, Math.min(after, segments.length - 1))
    let next = withBlockAt(placed, slot, lines)
    while (slot < segments.length - 1 && !keepsDepths(next, depths)) {
      slot++
      next = withBlockAt(placed, slot, lines)
    }
    placed = next
  }
  return placed.flatMap(({ segment, below }) => [...segment, ...below])
}

/** A segment and the blocks below it. */
interface PlacedSegment {
  readonly segment: readonly string[]
  readonly below: readonly string[]
}

function withBlockAt(
  placed: readonly PlacedSegment[],
  slot: number,
  lines: readonly string[],
): PlacedSegment[] {
  return placed.map(({ segment, below }, i) => ({
    segment,
    below: i === slot ? [...below, ...lines] : below,
  }))
}

/** True if the lines of the segments still have these depths. */
function keepsDepths(placed: readonly PlacedSegment[], depths: readonly number[]): boolean {
  const all = depthsOf(placed.flatMap(({ segment, below }) => [...segment, ...below]))
  const isSegmentLine = placed.flatMap(({ segment, below }) => [
    ...segment.map(() => true),
    ...below.map(() => false),
  ])
  const kept = all.filter((_, i) => isSegmentLine[i])
  return kept.every((depth, i) => depth === depths[i])
}

function depthsOf(lines: readonly string[]): readonly number[] {
  return lineDepths(classifyLines(lines))
}
