import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ITEM_ID_AT_END } from './checklist_parser.js'
import { classifyLines } from './note_lines.js'
import { type FakeView, Workspace } from './open_editors_fixture.js'
import { type SeededRandom, seededRandom } from './random_fixture.js'
import { textChanges } from './text_changes.js'

// Set these for a longer search, or to repeat a failure.
const RUNS = Number(process.env['RANDOM_RUNS'] ?? 100)
const FIRST_SEED = Number(process.env['RANDOM_SEED'] ?? 1)
const STEPS = 25

const ITEMS = ['ci-aaaaaa', 'ci-bbbbbb', 'ci-cccccc', 'ci-dddddd']
const NOTE = `- intro\n${ITEMS.map((id, i) => `- [ ] ${'ABCD'[i]} ^${id}`).join('\n')}\n\n^ck-one\n`

/** Sync and a user who only edits texts and states and adds lines, so that no item may go away. */
class Session {
  readonly steps: string[] = []
  private readonly workspace = new Workspace(NOTE)
  private view: FakeView
  private readonly views: readonly FakeView[]
  private readonly random: SeededRandom
  private readonly items = new Set(ITEMS)
  private count = 0

  constructor(random: SeededRandom, panes: number) {
    this.random = random
    this.view = this.workspace.open()
    this.views = [this.view, ...Array.from({ length: panes - 1 }, () => this.workspace.open())]
  }

  async step(): Promise<void> {
    vi.advanceTimersByTime(5000)
    const name = this.random.pick([
      'add line',
      'edit text',
      'edit state',
      'enter',
      'sync ids',
      'sync text',
      'sync state',
      'sync adds',
      'sync removes',
      'undo',
      'undo',
      'undo',
      'redo',
    ])
    this.view = this.random.pick(this.views)
    await this.run(name)
    // What Obsidian does about 10 ms later.
    for (const view of this.views.filter(({ text }) => text !== this.view.text)) {
      view.edit([...textChanges(view.text, this.view.text)], 'set')
    }
    this.steps.push(`${name}:\n${this.view.text}`)
  }

  /** Items that are gone or broken, and lines that are not whole. */
  problems(): readonly string[] {
    const lines = this.view.text.split('\n')
    const lost = Array.from(this.items).filter(
      (id) => !lines.some((line) => isTask(line) && ITEM_ID_AT_END.exec(line)?.[1] === id),
    )
    const broken = lines.filter((line) => /\^c[ik]-.*\^c[ik]-/.test(line))
    const isEndWhole = lines.slice(-3).join('\n') === '\n^ck-one\n'
    return [...lost, ...broken, ...(isEndWhole ? [] : ['the end of the list'])]
  }

  private async run(name: string): Promise<void> {
    if (name === 'undo') {
      await this.view.undo()
    } else if (name === 'redo') {
      await this.view.redo()
    } else if (name.startsWith('sync')) {
      const text = this.written(name, this.view.text)
      this.workspace.editors.write('a.md', () => text)
    } else {
      this.edit(name)
    }
  }

  private edit(name: string): void {
    const { doc } = this.view.state
    const number = 1 + this.random.below(doc.lines - 3)
    const { from, to, text } = doc.line(number)
    const id = / \^ci-\S+ *$/.exec(text)?.[0] ?? ''
    const end = to - id.length
    const start = from + (/^- (?:\[.\] )?/.exec(text)?.[0].length ?? 0)
    if (name === 'add line') {
      const isAbove = this.random.below(2) === 0
      const line = `- [ ] ${this.newText()}`
      this.view.edit({ from: isAbove ? from : to, insert: isAbove ? `${line}\n` : `\n${line}` })
    } else if (name === 'enter' && end > from) {
      this.view.dispatch(this.view.state.update({ selection: { anchor: end } }))
      this.view.enter()
      this.view.type(this.newText())
    } else if (name === 'edit state' && isTask(text)) {
      this.view.setState(number - 1, this.random.pick([' ', 'x', '-']))
    } else {
      const middle = start + this.random.below(Math.max(1, end - start))
      this.view.edit({ from: middle, to: Math.max(middle, end), insert: this.newText() })
    }
  }

  private written(name: string, text: string): string {
    const lines = text.split('\n')
    const items = lines.flatMap((line, i) => (/^- \[.\] .* \^ci-/.test(line) ? [i] : []))
    if (items.length === 0) {
      return text
    }
    const line = this.random.pick(items)
    const old = (lines[line] ?? '').trimEnd()
    const id = / \^(ci-\S+)$/.exec(old)?.[1] ?? ''
    if (name === 'sync ids') {
      return lines
        .map((each) => (/^- \[.\] [^^]+$/.test(each) ? this.withNewId(each) : each))
        .join('\n')
    }
    if (name === 'sync text') {
      lines[line] = `${old.slice(0, 6)}${this.newText()} ^${id}`
    } else if (name === 'sync state') {
      lines[line] = `- [${this.random.pick(['x', '-', '/'])}${old.slice(4)}`
    } else if (name === 'sync adds') {
      lines.splice(line, 0, this.withNewId(`- [ ] ${this.newText()}`))
      this.items.add(/\^(ci-\S+)$/.exec(lines[line] ?? '')?.[1] ?? '')
    } else if (items.length > 2) {
      lines.splice(line, 1)
      this.items.delete(id)
    }
    return lines.join('\n')
  }

  private withNewId(line: string): string {
    return `${line} ^ci-${String(this.count++).padStart(6, '0')}`
  }

  private newText(): string {
    return `t${this.count++}`
  }
}

function isTask(line: string): boolean {
  return classifyLines([line])[0]?.kind === 'task'
}

async function runSession(seed: number, panes: number): Promise<void> {
  const session = new Session(seededRandom(seed), panes)
  const next = async (left: number): Promise<void> => {
    if (left === 0) {
      return
    }
    await session.step()
    const problems = session.problems()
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
  it.each([1, 2])('never breaks an item, with the note in %i pane(s)', async (panes) => {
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
