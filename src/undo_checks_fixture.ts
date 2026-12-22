// What must hold after an undo, for the random test of the undo repair. In its notes every text is a
// word of its own, such as `u12.`, so a line shows where its pieces come from.
import { Text } from '@codemirror/state'
import { textChanges } from './text_changes.js'

const WORDS = /[us]\d+\.|ci-\w{6}/g
const ITEM = /^- \[.\] (?:.* )?\^(ci-\w{6})$/u

/** Who changed a line with an ID, in this order. */
interface LineHistory {
  readonly isWritten: boolean
  /**
   * The user changed it before and after a write by sync, or sync removed it. The ADR allows a mix
   * then.
   */
  readonly canMix: boolean
}

/** Follows the edits and writes of one note, and finds what an undo broke. */
export class UndoChecks {
  /** The note has a mix that the ADR allows. After that only lost items and IDs count. */
  hasKnownMix = false
  /** Words and IDs on lines that sync wrote or removed. */
  private readonly syncWords = new Set<string>()
  /** Words and IDs on the lines next to one that sync removed. */
  private readonly neighbourWords = new Set<string>()
  private hasBlankNeighbour = false
  /** Every text of the items that sync removed. */
  private readonly removedLines = new Set<string>()
  /** The words that were on the line of an item, by ID. */
  private readonly wordsById = new Map<string, Set<string>>()
  /** Every text that a line had. */
  private readonly texts = new Set<string>()
  /** The same with states and IDs. */
  private readonly lines = new Set<string>()
  /** Items that the user neither made nor deleted, so that no undo can remove them. */
  private readonly items: Set<string>
  /** Items that sync gave an ID. */
  private readonly addedIds = new Set<string>()
  /** Words of items that sync removed. */
  private readonly removedWords = new Set<string>()
  private readonly histories = new Map<string, LineHistory>()

  constructor(note: string, items: Iterable<string>) {
    this.items = new Set(items)
    this.remember(note)
  }

  /** The user changed the note. */
  edited(before: string, after: string): void {
    this.remember(after)
    this.inheritNeighbours(before, after)
    const lines = new Set(after.split('\n'))
    const ids = idsIn(after)
    for (const line of before.split('\n').filter((each) => !lines.has(each))) {
      const id = ITEM.exec(line)?.[1]
      if (id !== undefined) {
        const isWritten = this.histories.get(id)?.isWritten ?? false
        this.histories.set(id, { isWritten, canMix: isWritten })
        if (!ids.has(id)) {
          this.items.delete(id)
        }
      }
    }
  }

  /** Sync changed the note. */
  written(before: string, after: string): void {
    this.remember(after)
    const oldLines = before.split('\n')
    const newLines = after.split('\n')
    for (const line of newLines.filter((each) => !oldLines.includes(each))) {
      const id = ITEM.exec(line)?.[1] ?? ''
      const isNew = !before.includes(id)
      if (isNew && before.includes(line.replace(/ \S+$/, ''))) {
        this.addedIds.add(id)
      } else if (isNew) {
        this.items.add(id)
      }
      this.histories.set(id, { canMix: false, ...this.histories.get(id), isWritten: true })
      this.addSyncWords(this.wordsById.get(id) ?? [])
    }
    if (newLines.length < oldLines.length) {
      this.removed(oldLines, newLines)
    }
    // A line that sync adds where it removed another one.
    this.inheritNeighbours(after, before)
  }

  /** The lines next to those that are only in `lines` are next to a removed line if those were. */
  private inheritNeighbours(lines: string, others: string): void {
    const all = lines.split('\n')
    const kept = new Set(others.split('\n'))
    for (const [i, line] of all.entries()) {
      const around = [all[i - 1] ?? '', all[i + 1] ?? '']
      // Blank lines look the same, so any of them can be the one next to the removed line.
      const isNext = (each: string): boolean =>
        this.isNeighbour(each) || (this.hasBlankNeighbour && each.trim() === '')
      if (!kept.has(line) && [line, ...around].some(isNext)) {
        this.addNeighbours([line, ...around])
      }
    }
  }

  private isNeighbour(line: string): boolean {
    return wordsIn(line).some((word) => this.neighbourWords.has(word))
  }

  private addNeighbours(lines: readonly string[]): void {
    for (const line of lines) {
      this.hasBlankNeighbour ||= line.trim() === ''
      wordsIn(line).forEach((word) => this.neighbourWords.add(word))
    }
  }

  private removed(oldLines: readonly string[], newLines: readonly string[]): void {
    for (const [i, line] of oldLines.entries()) {
      const id = ITEM.exec(line)?.[1]
      if (id !== undefined && !newLines.includes(line)) {
        this.items.delete(id)
        this.histories.set(id, { isWritten: true, canMix: true })
        for (const word of this.wordsById.get(id) ?? []) {
          this.removedWords.add(word)
        }
        this.addSyncWords([id, ...(this.wordsById.get(id) ?? [])])
        this.addNeighbours([oldLines[i - 1] ?? '', oldLines[i + 1] ?? ''])
        for (const known of this.lines) {
          // Also from before it got its ID.
          if (known.endsWith(`^${id}`) || known.startsWith(line.replace(/ \S+$/, ''))) {
            this.removedLines.add(known)
          }
        }
      }
    }
  }

  /** What is wrong with a note, whatever changed it. */
  problems(text: string): readonly string[] {
    const lines = text.split('\n')
    const found = new Set(lines.map((line) => ITEM.exec(line)?.[1]))
    const broken = lines.filter((line) => /\^c[ik]-.*\^c[ik]-/.test(line))
    return [
      ...Array.from(this.items)
        .filter((id) => !found.has(id))
        .map((id) => `${id} is gone`),
      ...broken.map((line) => `two IDs in "${line}"`),
      ...(lines.filter((line) => line === '^ck-one').length === 1 ? [] : ['no checklist ID']),
    ]
  }

  /**
   * `before` is the note before the undo, `plain` what CodeMirror made of it, and `text` what the
   * repair made of that.
   */
  problemsAfterUndo(before: string, plain: string, text: string): readonly string[] {
    this.inheritNeighbours(before, plain)
    this.inheritNeighbours(plain, before)
    for (const line of before.split('\n')) {
      const id = ITEM.exec(line)?.[1] ?? ''
      const history = this.histories.get(id)
      // The undo removes a line that sync wrote. If it comes back, it lacks what sync wrote.
      if (history?.isWritten === true && !idsIn(plain).has(id)) {
        this.histories.set(id, { ...history, canMix: true })
      }
    }
    return [
      ...this.problems(text),
      ...(this.hasKnownMix ? [] : [...this.mixes(text), ...this.changedLines(before, plain, text)]),
    ]
  }

  /** Lines that the repair changed although sync has nothing to do with them. */
  private changedLines(before: string, plain: string, text: string): readonly string[] {
    const lines = plain.split('\n')
    const repaired = text.split('\n')
    const isOurs = (line: string): boolean =>
      /s\d/.test(line) || wordsIn(line).some((word) => this.syncWords.has(word))
    const doc = Text.of(lines)
    // The undo removed or changed a line that sync wrote, and left pieces of it on this one.
    const oldLines = before.split('\n')
    const isOursGone = oldLines.some((line) => isOurs(line) && !lines.includes(line))
    const isWhole = (piece: string): boolean =>
      piece !== '' && repaired.includes(piece) && this.lines.has(piece)
    const hasPieces = (line: string): boolean =>
      !this.lines.has(line) &&
      // A blank line next to a removed one.
      ((this.hasBlankNeighbour && wordsIn(line).length === 0) ||
        // Two lines that the repair separated.
        Array.from(line).some((_, i) => isWhole(line.slice(0, i)) && isWhole(line.slice(i))) ||
        oldLines.some(
          (old) =>
            repaired.includes(old) &&
            // Nothing of the user is behind an ID, so that is from a removed line.
            ((this.removedWords.size > 0 && ITEM.test(old) && line.startsWith(old)) ||
              // The line next to a removed one loses the pieces of that one.
              (this.isNeighbour(old) && line.includes(old)) ||
              (isOursGone && wordsIn(old).length > 0 && line.includes(old))),
        ))
    const far = textChanges(plain, text).filter(({ from, to }) => {
      const first = doc.lineAt(from).number - 1
      const around = lines.slice(Math.max(0, first - 1), doc.lineAt(to).number + 1)
      return !isOursGone && !around.some((line) => isOurs(line) || hasPieces(line))
    })
    // The undo turned a line that sync wrote into another one, and the repair took that back.
    const isTakenBack = (i: number): boolean => {
      const now = repaired[i] ?? ''
      return isOurs(now) && oldLines.includes(now) && !lines.includes(now)
    }
    return [
      ...lines
        .filter(
          (line, i) =>
            wordsIn(line).length > 0 &&
            !isOurs(line) &&
            !hasPieces(line) &&
            !isTakenBack(i) &&
            !repaired.includes(line),
        )
        .map((line) => `the repair changed "${line}"`),
      ...far.map(({ from, to }) => `the repair changed ${from} to ${to}`),
    ]
  }

  /** Lines with a text that no edit gave them, if no known limit of the ADR explains it. */
  private mixes(text: string): readonly string[] {
    const lines = text.split('\n')
    const mixes = lines.flatMap((line, i) =>
      this.texts.has(textOf(line)) ? [] : [{ line, above: lines[i - 1] ?? '' }],
    )
    const unknown = mixes.filter(
      ({ line, above }) => !this.isKnownLimit(line) && !this.isEndOfLine(line, above),
    )
    this.hasKnownMix ||= mixes.length > unknown.length
    return unknown.map(({ line }) => `mix in "${line}"`)
  }

  private isKnownLimit(line: string): boolean {
    const id = ITEM.exec(line)?.[1]
    const words = wordsIn(line)
    if (this.isNeighbour(line) && this.isKnownNextToRemoved(line)) {
      return true
    }
    // Of a line that can mix, and that the undo then put on this one.
    const written = line.match(/s\d+/g) ?? []
    const isFromMix = Array.from(this.histories).some(
      ([other, { canMix }]) =>
        canMix && written.some((word) => this.wordsById.get(other)?.has(`${word}.`)),
    )
    if (isFromMix) {
      return true
    }
    // What comes back behind an added ID can be the user's, so the repair keeps it there.
    if (id !== undefined && this.addedIds.has(id) && this.neighbourWords.has(id)) {
      return true
    }
    return id === undefined
      ? words.length === 0 || words.some((word) => this.syncWords.has(word))
      : this.histories.get(id)?.canMix === true || words.some((word) => this.removedWords.has(word))
  }

  /** The end of a line, below that line or below the item that sync has added behind it. */
  private isEndOfLine(line: string, above: string): boolean {
    const id = ITEM.exec(above)?.[1] ?? ''
    const isAdded = this.histories.get(id)?.isWritten === true && this.isNeighbour(above)
    if (this.isNeighbour(above) && this.texts.has(textOf(above) + line)) {
      return true
    }
    return isAdded && line !== '' && Array.from(this.texts).some((text) => text.endsWith(line))
  }

  /** What the ADR allows where a line was that sync removed. */
  private isKnownNextToRemoved(line: string): boolean {
    const hasText = (from: number, to?: number): boolean =>
      this.texts.has(textOf(line.slice(from, to)))
    // The character and the space that Enter replaced on the removed line.
    const hasReplaced = hasText(0, -1) || hasText(0, -2)
    // Two lines of the user without an ID.
    const isJoined =
      !line.includes('^') && Array.from(line).some((_, i) => i > 0 && hasText(0, i) && hasText(i))
    // An indent that went with the removed line.
    const isUnindented = Array.from(this.texts).some((text) => text.trimStart() === line)
    // A piece of the removed line on a line that the user had edited before.
    const isPiece = (piece: string): boolean =>
      Array.from(this.removedLines).some((removed) => removed.includes(piece))
    const hasPiece =
      !line.includes('^') &&
      Array.from(line).some(
        (_, i) =>
          i > 0 &&
          ((hasText(0, i) && isPiece(line.slice(i))) || (hasText(i) && isPiece(line.slice(0, i)))),
      )
    return hasReplaced || isJoined || isUnindented || hasPiece
  }

  private remember(note: string): void {
    for (const line of note.split('\n')) {
      this.texts.add(textOf(line))
      this.lines.add(line)
      const id = ITEM.exec(line)?.[1] ?? ''
      this.wordsById.set(id, new Set([...(this.wordsById.get(id) ?? []), ...wordsIn(line)]))
    }
  }

  private addSyncWords(words: Iterable<string>): void {
    for (const word of words) {
      this.syncWords.add(word)
    }
  }
}

/** The line without its state and ID, which sync changes on their own. */
function textOf(line: string): string {
  return line.replace(/^- \[.\]/u, '- []').replace(/ ?\^ci-\w+$/, '')
}

function wordsIn(text: string): readonly string[] {
  return text.match(WORDS) ?? []
}

function idsIn(text: string): ReadonlySet<string> {
  return new Set(wordsIn(text).filter((word) => word.startsWith('ci-')))
}
