import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type FakeView, Workspace } from './open_editors_fixture.js'
import { type SeededRandom, seededRandom } from './random_fixture.js'
import { textChanges } from './text_changes.js'
import { UndoChecks } from './undo_checks_fixture.js'

// Set these for a longer search, or to repeat a failure.
const RUNS = Number(process.env['RANDOM_RUNS'] ?? 150)
const FIRST_SEED = Number(process.env['RANDOM_SEED'] ?? 1)
const STEPS = 25

const ITEMS = ['ci-aaaaaa', 'ci-bbbbbb', 'ci-cccccc', 'ci-dddddd']
// Every text is a word of its own, so that the checks know where a piece comes from.
const NOTE = `# u1.

- u2.
${ITEMS.map((id, i) => `- [ ] u${i + 3}. ^${id}`).join('\n')}

^ck-one

u7.

- u8.
  u9.
- [ ] u10.
u11.: - [ ] u12. ^ci-other1
`

/** A line that the user edits. */
interface EditedLine {
  readonly view: FakeView
  readonly random: SeededRandom
  readonly text: string
  /** 1-based. */
  readonly number: number
  readonly from: number
  readonly to: number
  /** The text without the marker and the ID. */
  readonly start: number
  readonly end: number
  /** What a new line begins with. */
  readonly marker: string
  readonly word: string
  /** Run an edit and tell the checks. */
  readonly user: (edit: () => void) => void
}

const EDITS: Readonly<Record<string, (line: EditedLine) => void>> = {
  'add line': ({ view, random, from, to, marker, word, user }) => {
    const line = marker + word
    const change =
      random.below(2) === 0 ? { from, insert: `${line}\n` } : { from: to, insert: `\n${line}` }
    user(() => view.edit(change, 'input.type'))
  },
  'add blank line': ({ view, random, from, to, user }) => {
    user(() => view.edit({ from: random.pick([from, to]), insert: '\n' }, 'input.type'))
  },
  'append text': ({ view, start, end, word, user }) => {
    cursorAt(view, end)
    user(() => view.type((end > start ? ' ' : '') + word.slice(0, -1)))
    user(() => view.type(word.slice(-1)))
  },
  // One undo step: typing that goes on over a line break, or a paste.
  'type on': ({ view, start, end, marker, word, user }) => {
    if (end > start) {
      cursorAt(view, end)
      user(() => view.type(` ${word}`))
      user(() => view.enter(marker))
      user(() => view.type(`${word.slice(0, -1)}5.`))
    }
  },
  'paste and delete': ({ view, end, to, marker, word, user }) => {
    // Behind an ID it would be the user who breaks the item.
    if (end === to) {
      const insert = ` ${word}\n${marker}${word.slice(0, -1)}5.`
      user(() => view.edit({ from: to, insert }, 'input.paste'))
      vi.advanceTimersByTime(5000)
      user(() => view.edit({ from: to, to: to + insert.length }, 'delete'))
    }
  },
  'replace text': ({ view, start, end, word, user }) => {
    user(() => view.edit({ from: start, to: end, insert: word }, 'input.type'))
  },
  'set state': ({ view, random, text, number, user }) => {
    if (/^- \[.\] /.test(text)) {
      user(() => view.setState(number - 1, random.pick([' ', 'x', '-'])))
    }
  },
  enter: ({ view, start, end, marker, word, user }) => {
    if (end > start) {
      cursorAt(view, end)
      user(() => view.enter(marker))
      user(() => view.type(word))
    }
  },
  'shift enter': ({ view, start, end, word, user }) => {
    if (end > start) {
      cursorAt(view, end)
      user(() => view.shiftEnter('  '))
      user(() => view.type(word))
    }
  },
  'delete line': ({ view, from, to, user }) => {
    const isLast = to === view.text.length
    const change = isLast ? { from: Math.max(0, from - 1), to } : { from, to: to + 1 }
    user(() => view.edit(change, 'delete'))
  },
  'delete text': ({ view, start, end, user }) => {
    user(() => view.edit({ from: start, to: end }, 'delete'))
  },
}
const WRITES = ['sync ids', 'sync text', 'sync text', 'sync state', 'sync adds', 'sync removes']

const HISTORY = ['undo', 'undo', 'undo', 'undo', 'undo', 'redo', 'redo', 'rename', 'rename']

/** A user and sync that change a note in turns. */
class Session {
  readonly steps: string[] = []
  private readonly workspace = new Workspace(NOTE)
  private readonly checks = new UndoChecks(NOTE, ITEMS)
  private view: FakeView
  private readonly views: readonly FakeView[]
  private readonly random: SeededRandom
  private path = 'a.md'
  /** The ID on the line that was changed last. Most trouble comes from changing it again. */
  private lastId = ITEMS[0] ?? ''
  /** The line above the one that sync removed last. */
  private lineAboveRemoved: string | undefined
  private count = 100

  constructor(random: SeededRandom, panes: number) {
    this.random = random
    this.view = this.workspace.open()
    this.views = [this.view, ...Array.from({ length: panes - 1 }, () => this.workspace.open())]
  }

  /** Returns what went wrong. */
  async step(): Promise<readonly string[]> {
    // CodeMirror undoes edits within half a second as one.
    vi.advanceTimersByTime(this.random.pick([5000, 5000, 50]))
    const name = this.random.pick([...Object.keys(EDITS), ...WRITES, ...HISTORY])
    this.view = this.random.pick(this.views)
    const problems = await this.run(name)
    // What Obsidian does about 10 ms later.
    for (const view of this.views.filter(({ text }) => text !== this.view.text)) {
      view.edit([...textChanges(view.text, this.view.text)], 'set')
    }
    return problems
  }

  private async run(name: string): Promise<readonly string[]> {
    if (name === 'undo' || name === 'redo') {
      const before = this.view.text
      const plain = await this.view[name]()
      this.log(name, `${plain}\n--- repaired:\n${this.view.text}`)
      return this.checks.problemsAfterUndo(before, plain, this.view.text)
    }
    if (name === 'rename') {
      const newPath = this.path === 'a.md' ? 'b.md' : 'a.md'
      this.workspace.rename(this.path, newPath)
      this.workspace.editors.noteMoved(this.path, newPath)
      this.path = newPath
    } else if (name.startsWith('sync')) {
      const text = this.written(name, this.view.text)
      this.checks.written(this.view.text, text)
      this.workspace.editors.write(this.path, () => text)
    } else {
      this.edit(name)
    }
    this.log(name, this.view.text)
    return this.checks.problems(this.view.text)
  }

  private log(name: string, text: string): void {
    this.steps.push(`${name} in pane ${this.views.indexOf(this.view)}:\n${text}`)
  }

  private edit(name: string): void {
    const { view, random } = this
    const { doc } = view.state
    const lines = view.text.split('\n')
    const above = lines.findIndex((line) => line !== '' && line === this.lineAboveRemoved)
    const last =
      above !== -1 && random.below(2) === 0
        ? above
        : lines.findIndex((line) => line.endsWith(this.lastId))
    const isAgain = last !== -1 && random.below(3) === 0
    const line = doc.line(isAgain ? last + 1 : 1 + random.below(doc.lines))
    const { from, to, text, number } = line
    // The user leaves the ID of the checklist alone.
    if (text.includes('^ck-')) {
      return
    }
    this.lastId = /\^ci-\S+$/.exec(text)?.[0] ?? this.lastId
    const end = to - (/ \^ci-\S+$/.exec(text)?.[0].length ?? 0)
    const start = Math.min(end, from + (/^\s*(?:- |# )?(?:\[.\] )?/.exec(text)?.[0].length ?? 0))
    const user = (edit: () => void): void => {
      const before = view.text
      edit()
      this.checks.edited(before, view.text)
    }
    const marker = random.pick(['- [ ] ', '- ', ''])
    const word = this.newText('u')
    EDITS[name]?.({ view, random, text, number, from, to, start, end, marker, word, user })
  }

  private written(name: string, text: string): string {
    const lines = text.split('\n')
    const end = lines.indexOf('^ck-one')
    const items = lines.flatMap((line, i) => (i < end && /^- \[.\] .*\^ci-/.test(line) ? [i] : []))
    if (items.length < 3) {
      return text
    }
    const last = items.find((i) => lines[i]?.endsWith(this.lastId))
    const line = last !== undefined && this.random.below(2) === 0 ? last : this.random.pick(items)
    const old = lines[line] ?? ''
    const id = /\^ci-\S+$/.exec(old)?.[0] ?? ''
    if (name === 'sync ids') {
      return lines
        .map((each, i) => (i < end && /^- \[.\] [^^]*\.$/.test(each) ? this.withNewId(each) : each))
        .join('\n')
    }
    if (name === 'sync text') {
      lines[line] = `${old.slice(0, 6)}${this.newText('s')} ${id}`
    } else if (name === 'sync state') {
      lines[line] = `- [${this.random.pick(['x', '-', '/'])}${old.slice(4)}`
    } else if (name === 'sync adds') {
      lines.splice(line, 0, this.withNewId(`- [ ] ${this.newText('s')}`))
    } else {
      this.lineAboveRemoved = lines[line - 1]
      lines.splice(line, 1)
    }
    return lines.join('\n')
  }

  private withNewId(line: string): string {
    return `${line} ^ci-${String(this.count++).padStart(6, '0')}`
  }

  private newText(prefix: string): string {
    return `${prefix}${this.count++}.`
  }
}

function cursorAt(view: FakeView, anchor: number): void {
  view.dispatch(view.state.update({ selection: { anchor } }))
}

async function runSession(seed: number, panes: number): Promise<void> {
  const session = new Session(seededRandom(seed), panes)
  const next = async (left: number): Promise<void> => {
    if (left === 0) {
      return
    }
    const problems = await session.step()
    if (problems.length > 0) {
      throw new Error(`Seed ${seed}: ${problems.join(', ')}\n\n${session.steps.join('\n\n')}`)
    }
    await next(left - 1)
  }
  await next(STEPS)
}

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000 })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('undo with random edits and writes by sync', () => {
  it.each([1, 2])('breaks nothing, with the note in %i pane(s)', async (panes) => {
    const run = async (left: number): Promise<void> => {
      if (left > 0) {
        await runSession(FIRST_SEED + RUNS - left, panes)
        await run(left - 1)
      }
    }
    await run(RUNS)
    expect(RUNS).toBeGreaterThan(0)
  })
})
