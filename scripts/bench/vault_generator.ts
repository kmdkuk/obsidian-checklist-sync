// Builds the notes of a benchmark vault. Node runs this file directly.
import type { VaultParams } from './options.ts'

/** Raise it whenever the generated text changes, so that stored vaults are not reused. */
export const GENERATOR_VERSION = 1

/** One note of a vault that is not written to disk yet. */
export interface GeneratedNote {
  /** Relative to the vault, with `/`. */
  readonly path: string
  readonly text: string
}

type Random = () => number

/** What a note holds besides its body text. */
type NoteKind =
  | { readonly kind: 'copy'; readonly block: string }
  | { readonly kind: 'mirror'; readonly line: string }
  | { readonly kind: 'plain' }
  | { readonly kind: 'none' }

interface Checklist {
  /** The list and its ID line, the same text in every copy. */
  readonly block: string
  /** The task line of the first item. */
  readonly firstItem: string
}

const SEED = 0x1979
const NOTES_PER_FOLDER = 500
const PLAIN_SHARE = 0.25
const WORDS = [
  'apple',
  'budget',
  'camera',
  'draft',
  'engine',
  'folder',
  'garden',
  'harbor',
  'island',
  'jacket',
  'kettle',
  'ledger',
  'meeting',
  'notebook',
  'orange',
  'passport',
  'question',
  'report',
  'ticket',
  'umbrella',
  'voyage',
  'window',
  'yellow',
  'zipper',
] as const

/** The same parameters always give the same notes. */
export function generateNotes(params: VaultParams): readonly GeneratedNote[] {
  const random = mulberry32(SEED)
  const kinds = shuffled(noteKinds(params, random), random)
  return kinds.map((kind, i) => ({ path: notePath(i), text: noteText(kind, i, random) }))
}

function noteKinds({ notes, checklists, copies }: VaultParams, random: Random): NoteKind[] {
  let nextItem = 0
  const special: NoteKind[] = []
  for (let n = 0; n < checklists; n++) {
    const { block, firstItem } = syncedChecklist(n, nextItem, random)
    nextItem += block.split('^ci-').length - 1
    for (let copy = 0; copy < copies; copy++) {
      special.push({ kind: 'copy', block })
    }
    special.push({ kind: 'mirror', line: firstItem })
  }
  const rest = notes - special.length
  const plain = Math.floor(rest * PLAIN_SHARE)
  return [
    ...special,
    ...Array.from({ length: plain }, (): NoteKind => ({ kind: 'plain' })),
    ...Array.from({ length: rest - plain }, (): NoteKind => ({ kind: 'none' })),
  ]
}

function syncedChecklist(n: number, firstItemNumber: number, random: Random): Checklist {
  const lines = checklistLines(random, (i) => ` ^ci-${toId(firstItemNumber + i, 6)}`)
  return {
    block: `${lines.join('\n')}\n\n^ck-${toId(n, 8)}`,
    firstItem: lines[0] ?? '',
  }
}

/** 5 to 20 tasks, some nested up to two levels, some with lines without a checkbox. */
function checklistLines(random: Random, idSuffix: (item: number) => string): readonly string[] {
  const lines: string[] = []
  const count = between(5, 20, random)
  let depth = 0
  for (let i = 0; i < count; i++) {
    // The first item is at the top, and each later one at most one level below the one before.
    depth = i === 0 || random() < 0.6 ? 0 : Math.min(depth + 1, 2)
    const indent = '  '.repeat(depth)
    const state = random() < 0.4 ? 'x' : ' '
    lines.push(`${indent}- [${state}] ${words(between(2, 6, random), random)}${idSuffix(i)}`)
    // Not under the first item: a mirror is that one line, and by ADR 0002 lines under an item are
    // part of its mirrors, so the vault would be out of sync once they are synced too.
    if (i > 0 && random() < 0.2) {
      lines.push(`${indent}  - ${words(between(3, 8, random), random)}`)
    }
  }
  return lines
}

function noteText(kind: NoteKind, i: number, random: Random): string {
  const sections = [
    `---\ntags: [${words(1, random)}]\nnumber: ${i}\n---`,
    `# ${words(between(2, 5, random), random)}`,
    paragraph(random),
    ...checklistSection(kind, random),
    `## ${words(between(1, 4, random), random)}`,
    paragraph(random),
  ]
  return `${sections.join('\n\n')}\n`
}

/** The heading and the blank lines keep the list apart from the body around it. */
function checklistSection(kind: NoteKind, random: Random): readonly string[] {
  if (kind.kind === 'copy') {
    return ['## Checklist', kind.block]
  }
  if (kind.kind === 'mirror') {
    return ['## Today', kind.line]
  }
  return kind.kind === 'plain' ? ['## Tasks', checklistLines(random, () => '').join('\n')] : []
}

function paragraph(random: Random): string {
  const lines = Array.from({ length: between(2, 20, random) }, () => bodyLine(random))
  if (random() < 0.1) {
    lines.push('', '```js', `const ${words(1, random)} = ${between(1, 100, random)}`, '```')
  }
  return lines.join('\n')
}

function bodyLine(random: Random): string {
  const text = words(between(4, 14, random), random)
  const roll = random()
  if (roll < 0.15) {
    return `- ${text}`
  }
  return roll < 0.25 ? `${text} [[${words(2, random)}]]` : text
}

function words(count: number, random: Random): string {
  return Array.from({ length: count }, () => WORDS[between(0, WORDS.length - 1, random)]).join(' ')
}

/** An integer from `min` to `max`, both included. */
function between(min: number, max: number, random: Random): number {
  return min + Math.floor(random() * (max - min + 1))
}

function toId(n: number, length: number): string {
  return n.toString(36).padStart(length, '0')
}

function notePath(i: number): string {
  const folder = String(Math.floor(i / NOTES_PER_FOLDER)).padStart(3, '0')
  return `notes/${folder}/note-${String(i).padStart(6, '0')}.md`
}

function shuffled<T>(values: readonly T[], random: Random): readonly T[] {
  return values
    .map((value) => ({ value, key: random() }))
    .toSorted((a, b) => a.key - b.key)
    .map(({ value }) => value)
}

/** A small seeded generator: `Math.random` cannot be seeded. */
function mulberry32(seed: number): Random {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}
