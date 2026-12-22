import { ITEM_ID_AT_END } from './checklist_parser.js'

/** A replacement in a text. Offsets are UTF-16 units in the old text, `to` exclusive. */
export interface TextChange {
  readonly from: number
  readonly to: number
  readonly insert: string
}

/** Lines `[start, end)` of the old text and the lines of the new text that replace them. */
interface Hunk {
  readonly start: number
  readonly end: number
  readonly lines: readonly string[]
}

/** An old and a new line that are the same line, possibly changed. */
type LinePair = readonly [oldLine: number, newLine: number]

// The comparison needs a table of old times new lines. Above this it would block the editor.
const MAX_TABLE_SIZE = 1_000_000

/**
 * Small changes that turn one text into another, in order and not overlapping. Text that stays the
 * same is not replaced, so that an editor keeps its cursor and undo history there.
 */
export function textChanges(oldText: string, newText: string): readonly TextChange[] {
  if (oldText === newText) {
    return []
  }
  const oldLines = oldText.split('\n')
  const newLines = newText.split('\n')
  const starts: number[] = []
  let offset = 0
  for (const line of oldLines) {
    starts.push(offset)
    offset += line.length + 1
  }
  const changes = hunks(oldLines, newLines).flatMap((hunk): TextChange[] => {
    const change = hunkChange(oldLines, starts, hunk)
    return change.from === change.to && change.insert === '' ? [] : [change]
  })
  return joinTouching(changes)
}

/** The differences between the texts, from top to bottom. */
function hunks(oldLines: readonly string[], newLines: readonly string[]): readonly Hunk[] {
  const found: Hunk[] = []
  let oldLine = 0
  let newLine = 0
  const addUpTo = (oldEnd: number, newEnd: number): void => {
    const lines = newLines.slice(newLine, newEnd)
    if (oldEnd - oldLine === lines.length) {
      found.push(
        ...lines.map((line, i) => ({ start: oldLine + i, end: oldLine + i + 1, lines: [line] })),
      )
    } else {
      found.push({ start: oldLine, end: oldEnd, lines })
    }
  }
  for (const [oldPair, newPair] of linePairs(oldLines, newLines)) {
    addUpTo(oldPair, newPair)
    found.push({ start: oldPair, end: oldPair + 1, lines: newLines.slice(newPair, newPair + 1) })
    oldLine = oldPair + 1
    newLine = newPair + 1
  }
  addUpTo(oldLines.length, newLines.length)
  return found
}

function hunkChange(
  oldLines: readonly string[],
  starts: readonly number[],
  { start, end, lines }: Hunk,
): TextChange {
  const lineEnd = (line: number): number => (starts[line] ?? 0) + (oldLines[line] ?? '').length
  const insert = lines.join('\n')
  if (start < end && lines.length > 0) {
    const from = starts[start] ?? 0
    return trimmed(from, oldLines.slice(start, end).join('\n'), insert)
  }
  // Whole lines are added or removed with the line break above them, or below at the top.
  if (start > 0) {
    const from = lineEnd(start - 1)
    return start < end
      ? { from, to: lineEnd(end - 1), insert: '' }
      : { from, to: from, insert: lines.map((line) => `\n${line}`).join('') }
  }
  return { from: 0, to: starts[end] ?? 0, insert: lines.map((line) => `${line}\n`).join('') }
}

/** Replace only what differs. */
function trimmed(from: number, oldText: string, newText: string): TextChange {
  const shorter = Math.min(oldText.length, newText.length)
  // The start goes first: if text is added before an ID that ends with the same character as the
  // text, a cursor at the end of the text stays there.
  let head = 0
  while (head < shorter && oldText[head] === newText[head]) {
    head++
  }
  if (isInsidePair(oldText, head) || isInsidePair(newText, head)) {
    head--
  }
  let tail = 0
  while (
    tail < shorter - head &&
    oldText[oldText.length - 1 - tail] === newText[newText.length - 1 - tail]
  ) {
    tail++
  }
  if (
    isInsidePair(oldText, oldText.length - tail) ||
    isInsidePair(newText, newText.length - tail)
  ) {
    tail--
  }
  return {
    from: from + head,
    to: from + oldText.length - tail,
    insert: newText.slice(head, newText.length - tail),
  }
}

/** True if the offset is between the two UTF-16 units of one character. */
function isInsidePair(text: string, offset: number): boolean {
  return offset > 0 && (text.codePointAt(offset - 1) ?? 0) > 0xffff
}

function joinTouching(changes: readonly TextChange[]): readonly TextChange[] {
  const joined: TextChange[] = []
  for (const change of changes) {
    const last = joined[joined.length - 1]
    if (last?.to === change.from) {
      joined[joined.length - 1] = {
        from: last.from,
        to: change.to,
        insert: last.insert + change.insert,
      }
    } else {
      joined.push(change)
    }
  }
  return joined
}

/** The lines that both texts have, in order: as many equal ones as possible, then changed ones. */
function linePairs(oldLines: readonly string[], newLines: readonly string[]): readonly LinePair[] {
  const shorter = Math.min(oldLines.length, newLines.length)
  let head = 0
  while (head < shorter && oldLines[head] === newLines[head]) {
    head++
  }
  let tail = 0
  while (
    tail < shorter - head &&
    oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]
  ) {
    tail++
  }
  const oldEnd = oldLines.length - tail
  const newEnd = newLines.length - tail
  const middle = matchLines(oldLines.slice(head, oldEnd), newLines.slice(head, newEnd))
  return [
    ...Array.from({ length: head }, (_, i): LinePair => [i, i]),
    ...middle.map(([a, b]): LinePair => [a + head, b + head]),
    ...Array.from({ length: tail }, (_, i): LinePair => [oldEnd + i, newEnd + i]),
  ]
}

/** The heaviest common subsequence, where equal lines weigh more than changed ones. */
function matchLines(oldLines: readonly string[], newLines: readonly string[]): readonly LinePair[] {
  if (oldLines.length * newLines.length > MAX_TABLE_SIZE) {
    return []
  }
  const width = newLines.length + 1
  // Weight of the best match of the lines from `a` and `b` on.
  const best = new Uint32Array((oldLines.length + 1) * width)
  const at = (a: number, b: number): number => best[a * width + b] ?? 0
  const oldKeys = oldLines.map(toKey)
  const newKeys = newLines.map(toKey)
  const pairWeight = (a: number, b: number): number => weight(oldKeys[a], newKeys[b])
  for (let a = oldLines.length - 1; a >= 0; a--) {
    for (let b = newLines.length - 1; b >= 0; b--) {
      const own = pairWeight(a, b)
      const paired = own === 0 ? 0 : own + at(a + 1, b + 1)
      best[a * width + b] = Math.max(paired, at(a + 1, b), at(a, b + 1))
    }
  }
  const pairs: LinePair[] = []
  let a = 0
  let b = 0
  while (a < oldLines.length && b < newLines.length) {
    const own = pairWeight(a, b)
    if (own > 0 && at(a, b) === own + at(a + 1, b + 1)) {
      pairs.push([a, b])
      a++
      b++
    } else if (at(a, b) === at(a + 1, b)) {
      a++
    } else {
      b++
    }
  }
  return pairs
}

/** A line with its item ID, and its text without that ID. */
interface LineKey {
  readonly line: string
  readonly id: string | undefined
  readonly textBefore: string
}

function toKey(line: string): LineKey {
  const match = ITEM_ID_AT_END.exec(line)
  return { line, id: match?.[1], textBefore: match ? line.slice(0, match.index) : line }
}

function weight(oldKey: LineKey | undefined, newKey: LineKey | undefined): number {
  if (!oldKey || !newKey) {
    return 0
  }
  if (oldKey.line === newKey.line) {
    return 3
  }
  const isSameItem = oldKey.id !== undefined && oldKey.id === newKey.id
  const gotId =
    oldKey.id === undefined && newKey.id !== undefined && oldKey.line === newKey.textBefore
  return isSameItem || gotId ? 2 : 0
}
