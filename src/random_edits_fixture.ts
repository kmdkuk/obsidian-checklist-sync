// Random edits of a note, as a user would make them, for the random test of the sync engine.
import {
  type ChecklistCopy,
  type LineRange,
  type ParseOptions,
  parseNote,
} from './checklist_parser.js'
import type { SeededRandom } from './random_fixture.js'

/** What the test needs to know about an edit. */
export interface RandomEdit {
  readonly text: string
  /** Which copy of the note was edited. */
  readonly copy?: number
  readonly name: string
}

/** Makes texts that were not used before. */
export type NewText = () => string

/** Lines of a note that are one copy, and what is known about them. */
interface EditContext {
  readonly random: SeededRandom
  readonly newText: NewText
  readonly lines: readonly string[]
  readonly copy: ChecklistCopy
  /** 0-based numbers of all task lines, also of mirrors. */
  readonly taskLines: readonly number[]
}

type LineEdit = (context: EditContext) => readonly string[]

const STATES = [' ', 'x', '-', '/']
const LINE_EDITS: Readonly<Record<string, LineEdit>> = {
  state: ({ random, lines, taskLines }) =>
    changeLine(lines, random.pick(taskLines), (line) =>
      line.replace(/\[.\]/u, `[${random.pick(STATES)}]`),
    ),
  text: ({ random, lines, taskLines, newText }) =>
    changeLine(lines, random.pick(taskLines), (line) =>
      line.replace(/\] .*?( \^ci-\S+)?$/, `] ${newText()}$1`),
    ),
  'add note': ({ random, lines, taskLines, newText }) => {
    const line = random.pick(taskLines)
    const indent = indentOf(lines[line]) + random.pick(['  ', '    ', '\t'])
    return insertLine(
      lines,
      line + 1,
      `${indent}${random.pick(['- ', '* ', '', '# '])}${newText()}`,
    )
  },
  'add item': (context) => {
    const { random, lines, copy, newText } = context
    const line = insertPosition(context)
    const indent = line === copy.listRange.start ? '' : nearIndent(random, lines[line - 1])
    return insertLine(lines, line, `${indent}- [ ] ${newText()}`)
  },
  remove: ({ random, lines, copy }) => removeLine(lines, randomLine(random, copy.listRange)),
  move: (context) => {
    const { random, lines, copy } = context
    const from = randomLine(random, copy.listRange)
    const rest = removeLine(lines, from)
    const to = copy.listRange.start + random.below(copy.listRange.end - copy.listRange.start)
    return insertLine(rest, to, lines[from] ?? '')
  },
  indent: ({ random, lines, copy }) =>
    changeLine(
      lines,
      randomLine(random, copy.listRange),
      (line) => random.pick(['', '  ', '    ', '\t', '      ']) + line.trimStart(),
    ),
  preamble: ({ random, lines, copy, newText }) =>
    copy.preamble.length > 0 && random.below(2) === 0
      ? removeLine(lines, copy.listRange.start)
      : insertLine(lines, copy.listRange.start, `- ${newText()}`),
}

/**
 * Edit one line of one copy. The result still has a healthy copy with an item that has an ID,
 * because sync leaves other copies alone.
 */
export function randomCopyEdit(
  text: string,
  random: SeededRandom,
  newText: NewText,
  options: ParseOptions,
): RandomEdit {
  const end = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(end)
  const copies = parseNote(text, options).checklists
  const index = random.below(copies.length)
  const copy = copies[index]
  if (!copy) {
    throw new Error(`No copy to edit in ${text}`)
  }
  const { listRange } = copy
  const taskLines = lines.flatMap((line, i) =>
    i >= listRange.start && i < listRange.end && /^\s*(?:[-*+]|\d+[.)]) \[/.test(line) ? [i] : [],
  )
  const name = random.pick(Object.keys(LINE_EDITS))
  const edited = LINE_EDITS[name]?.({ random, newText, lines, copy, taskLines }).join(end) ?? text
  const result = parseNote(edited, { ...options, requiresItemIds: true })
  // A heading in the list moves the items above it out of the checklist.
  const hasHeading = /^ {0,3}# t/m.test(edited)
  return result.diagnostics.length === 0 &&
    result.checklists.length === copies.length &&
    !hasHeading
    ? { text: edited, name, copy: index }
    : { text, name: `no ${name}`, copy: index }
}

/** Change the state, the text or the lines of a mirror that is outside a copy. */
export function randomMirrorEdit(text: string, random: SeededRandom, newText: NewText): RandomEdit {
  const lines = text.split('\n')
  const mirrors = parseNote(text).mirrors
  const { range } = random.pick(mirrors)
  const line = range.start
  const name = random.pick(['mirror state', 'mirror text', 'mirror line', 'no mirror lines'])
  if (name === 'no mirror lines') {
    return { text: lines.filter((_, i) => i <= line || i >= range.end).join('\n'), name }
  }
  if (name === 'mirror line') {
    return { text: insertLine(lines, line + 1, `  - ${newText()}`).join('\n'), name }
  }
  const change = (old: string): string =>
    name === 'mirror state'
      ? old.replace(/\[.\]/u, `[${random.pick(STATES)}]`)
      : old.replace(/\] .*?( \^ci-\S+)$/, `] ${newText()}$1`)
  return { text: changeLine(lines, line, change).join('\n'), name }
}

function randomLine(random: SeededRandom, { start, end }: LineRange): number {
  return start + random.below(end - start)
}

function insertPosition({ random, copy }: EditContext): number {
  return copy.listRange.start + random.below(copy.listRange.end - copy.listRange.start + 1)
}

/** The indent of a line, or one that is deeper. */
function nearIndent(random: SeededRandom, line: string | undefined): string {
  return indentOf(line) + random.pick(['', '', '  ', '\t'])
}

function indentOf(line = ''): string {
  return line.slice(0, line.length - line.trimStart().length)
}

function changeLine(
  lines: readonly string[],
  at: number,
  change: (line: string) => string,
): readonly string[] {
  return lines.map((line, i) => (i === at ? change(line) : line))
}

function insertLine(lines: readonly string[], at: number, line: string): readonly string[] {
  return [...lines.slice(0, at), line, ...lines.slice(at)]
}

function removeLine(lines: readonly string[], at: number): readonly string[] {
  return lines.filter((_, i) => i !== at)
}
