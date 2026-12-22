// Command line of `pnpm bench`. Node runs this file directly.
import { parseArgs } from 'node:util'

export const SCENARIOS = [
  'parse',
  'index-build',
  'index-paths',
  'index-list',
  'note-change',
  'full-sync',
  'state-change',
] as const

/** Name of one measured operation, as `--scenario` takes it. */
export type Scenario = (typeof SCENARIOS)[number]

/** Size of one generated vault. */
export interface VaultParams {
  readonly notes: number
  /** Number of synced checklists. */
  readonly checklists: number
  /** Copies of each checklist, each in its own note. */
  readonly copies: number
}

/** What `pnpm bench` was asked to do, with the defaults filled in. */
export interface BenchOptions {
  readonly vaults: readonly VaultParams[]
  readonly scenarios: readonly Scenario[]
  readonly savePath?: string
}

const DEFAULT_NOTES: readonly number[] = [1000, 10_000, 50_000]
const DEFAULT_COPIES = 5
const NOTES_PER_CHECKLIST = 100

export const USAGE = `Usage:
  pnpm bench [--notes N[,N...]] [--checklists N] [--copies M]
             [--scenario NAME[,NAME...]] [--save FILE]
  pnpm bench:compare BEFORE.json AFTER.json

Scenarios: ${SCENARIOS.join(', ')}
Defaults: --notes ${DEFAULT_NOTES.join(',')} --copies ${DEFAULT_COPIES},
          --checklists notes/${NOTES_PER_CHECKLIST} (at least 1), all scenarios`

/** pnpm passes a `--` before the script's arguments on to the script. */
export function withoutSeparator(args: readonly string[]): readonly string[] {
  return args[0] === '--' ? args.slice(1) : args
}

/** Throws an `Error` that says which argument is wrong. */
export function parseBenchArgs(args: readonly string[]): BenchOptions {
  const { values } = parseArgs({
    args: [...withoutSeparator(args)],
    options: {
      notes: { type: 'string' },
      checklists: { type: 'string' },
      copies: { type: 'string' },
      scenario: { type: 'string' },
      save: { type: 'string' },
    },
    allowPositionals: false,
    strict: true,
  })
  const notes =
    values.notes === undefined
      ? DEFAULT_NOTES
      : unique(splitList('--notes', values.notes).map((text) => toCount('--notes', text)))
  const copies = values.copies === undefined ? DEFAULT_COPIES : toCount('--copies', values.copies)
  const checklists =
    values.checklists === undefined ? undefined : toCount('--checklists', values.checklists)
  if (values.save === '') {
    throw new Error('--save needs a file path')
  }
  return {
    vaults: notes.map((count) => toVault(count, copies, checklists)),
    scenarios:
      values.scenario === undefined
        ? SCENARIOS
        : unique(splitList('--scenario', values.scenario).map(toScenario)),
    ...(values.save === undefined ? {} : { savePath: values.save }),
  }
}

function toVault(notes: number, copies: number, checklists: number | undefined): VaultParams {
  const count = checklists ?? Math.max(1, Math.floor(notes / NOTES_PER_CHECKLIST))
  // Every copy and every mirror needs a note of its own.
  if (count * (copies + 1) > notes) {
    throw new Error(
      `Too few notes: --checklists ${count} with --copies ${copies} does not fit in --notes ${notes}`,
    )
  }
  return { notes, checklists: count, copies }
}

function splitList(option: string, value: string): readonly string[] {
  const parts = value.split(',')
  if (parts.includes('')) {
    throw new Error(`${option} has an empty entry: "${value}"`)
  }
  return parts
}

function toCount(option: string, text: string): number {
  const count = Number(text)
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(count) || count < 1) {
    throw new Error(`${option} must be a positive integer, not "${text}"`)
  }
  return count
}

function toScenario(name: string): Scenario {
  const scenario = SCENARIOS.find((known) => known === name)
  if (scenario === undefined) {
    throw new Error(`Unknown scenario: "${name}"`)
  }
  return scenario
}

function unique<T>(values: readonly T[]): readonly T[] {
  return Array.from(new Set(values))
}
