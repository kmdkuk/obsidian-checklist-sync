// The stored form of a benchmark run, and the tables made from it. Node runs this file directly.
import type { VaultParams } from './options.ts'

/** The result of one scenario on one vault. */
export interface BenchEntry {
  readonly scenario: string
  readonly vault: VaultParams
  readonly generatorVersion: number
  /** Times are in milliseconds. */
  readonly mean: number
  readonly p50: number
  readonly p99: number
  /** Margin of error of the mean. */
  readonly moe: number
  /** `moe` in percent of the mean. */
  readonly rme: number
  readonly samples: number
}

/** What `--save` writes: the results and the machine they were measured on. */
export interface BenchReport {
  readonly formatVersion: 1
  readonly createdAt: string
  readonly node: string
  readonly cpu: string
  readonly entries: readonly BenchEntry[]
}

/** The part of Vitest's latency statistics that is kept. */
export interface Latency {
  readonly mean: number
  readonly p50: number
  readonly p99: number
  readonly moe: number
  readonly rme: number
  readonly samplesCount: number
}

/** One row of `bench:compare`: a result found in both reports or in only one. */
export type Comparison =
  | {
      readonly kind: 'both'
      readonly before: BenchEntry
      readonly after: BenchEntry
      /** Of the mean; positive is slower. Absent if the mean before is 0. */
      readonly changePercent?: number
      readonly withinNoise: boolean
    }
  | { readonly kind: 'before-only'; readonly before: BenchEntry }
  | { readonly kind: 'after-only'; readonly after: BenchEntry }

/** Keep the statistics that reports store, in a form that survives JSON. */
export function toEntry(
  key: Pick<BenchEntry, 'scenario' | 'vault' | 'generatorVersion'>,
  { mean, p50, p99, moe, rme, samplesCount }: Latency,
): BenchEntry {
  // Infinite for a mean of 0, and JSON would turn that into null.
  return { ...key, mean, p50, p99, moe, rme: Number.isFinite(rme) ? rme : 0, samples: samplesCount }
}

/** Throws an `Error` if the text is not a report. */
export function reportFromJson(text: string): BenchReport {
  const data: unknown = JSON.parse(text)
  if (!isRecord(data) || data['formatVersion'] !== 1) {
    throw new Error('Not a benchmark report of format version 1')
  }
  const { entries } = data
  if (!Array.isArray(entries)) {
    throw new Error('Benchmark report: "entries" must be an array')
  }
  return {
    formatVersion: 1,
    createdAt: stringField(data, 'createdAt'),
    node: stringField(data, 'node'),
    cpu: stringField(data, 'cpu'),
    entries: entries.map(entryFromData),
  }
}

/** The table `pnpm bench` prints: one row per result. */
export function summaryTable(report: BenchReport): string {
  const header = [...KEY_HEADER, 'mean', 'p50', 'p99', '±%', 'samples']
  const rows = report.entries.map((entry) => [
    ...keyCells(entry),
    formatMs(entry.mean),
    formatMs(entry.p50),
    formatMs(entry.p99),
    entry.rme.toFixed(1),
    String(entry.samples),
  ])
  return formatTable([header, ...rows])
}

/** In the order of `before`, followed by what only `after` has. */
export function compareReports(before: BenchReport, after: BenchReport): readonly Comparison[] {
  const remaining = new Map(after.entries.map((entry) => [entryKey(entry), entry]))
  const compared = before.entries.map((entry): Comparison => {
    const other = remaining.get(entryKey(entry))
    remaining.delete(entryKey(entry))
    return other ? compareEntries(entry, other) : { kind: 'before-only', before: entry }
  })
  const added = Array.from(remaining.values(), (entry): Comparison => {
    return { kind: 'after-only', after: entry }
  })
  return [...compared, ...added]
}

/** The output of `bench:compare`, led by a warning for each difference in environment. */
export function comparisonTable(before: BenchReport, after: BenchReport): string {
  const header = [...KEY_HEADER, 'before', 'after', 'change', 'note']
  const rows = compareReports(before, after).map(comparisonRow)
  return [...environmentWarnings(before, after), formatTable([header, ...rows])].join('\n')
}

const KEY_HEADER: readonly string[] = ['scenario', 'notes', 'checklists', 'copies']

function keyCells({ scenario, vault }: BenchEntry): readonly string[] {
  return [scenario, String(vault.notes), String(vault.checklists), String(vault.copies)]
}

function entryKey(entry: BenchEntry): string {
  return [...keyCells(entry), entry.generatorVersion].join(' ')
}

function compareEntries(before: BenchEntry, after: BenchEntry): Comparison {
  const difference = after.mean - before.mean
  return {
    kind: 'both',
    before,
    after,
    ...(before.mean === 0 ? {} : { changePercent: (difference / before.mean) * 100 }),
    withinNoise: Math.abs(difference) <= before.moe + after.moe,
  }
}

function comparisonRow(comparison: Comparison): readonly string[] {
  if (comparison.kind === 'before-only') {
    const { before } = comparison
    return [...keyCells(before), formatMs(before.mean), '-', '-', 'only in before']
  }
  if (comparison.kind === 'after-only') {
    const { after } = comparison
    return [...keyCells(after), '-', formatMs(after.mean), '-', 'only in after']
  }
  const { before, after, changePercent, withinNoise } = comparison
  return [
    ...keyCells(before),
    formatMs(before.mean),
    formatMs(after.mean),
    formatChange(changePercent),
    withinNoise ? 'within noise' : '',
  ]
}

function environmentWarnings(before: BenchReport, after: BenchReport): readonly string[] {
  const versions = ({ entries }: BenchReport): string =>
    Array.from(new Set(entries.map((entry) => entry.generatorVersion)))
      .toSorted((a, b) => a - b)
      .join(', ')
  const environments = [
    ['Node', before.node, after.node],
    ['CPU', before.cpu, after.cpu],
    ['generator version', versions(before), versions(after)],
  ]
  return environments.flatMap(([name, old, current]) =>
    old === current ? [] : [`Warning: ${name} differs: ${old} -> ${current}`],
  )
}

/** The first column is aligned left, the others right. */
function formatTable(rows: ReadonlyArray<readonly string[]>): string {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map((row) => (row[column] ?? '').length)),
  )
  return rows
    .map((row) =>
      row
        .map((cell, column) => {
          const width = widths[column] ?? 0
          return column === 0 ? cell.padEnd(width) : cell.padStart(width)
        })
        .join('  ')
        .trimEnd(),
    )
    .join('\n')
}

/** Three significant digits, and no fraction from 100 ms on. */
function formatMs(ms: number): string {
  return `${ms >= 100 ? ms.toFixed(0) : ms.toPrecision(3)} ms`
}

function formatChange(percent: number | undefined): string {
  if (percent === undefined) {
    return 'n/a'
  }
  return `${percent >= 0 ? '+' : ''}${percent.toFixed(1)}%`
}

function entryFromData(data: unknown): BenchEntry {
  if (!isRecord(data) || !isRecord(data['vault'])) {
    throw new Error('Benchmark report: an entry or its "vault" is not an object')
  }
  const { vault } = data
  return {
    scenario: stringField(data, 'scenario'),
    vault: {
      notes: numberField(vault, 'notes'),
      checklists: numberField(vault, 'checklists'),
      copies: numberField(vault, 'copies'),
    },
    generatorVersion: numberField(data, 'generatorVersion'),
    mean: numberField(data, 'mean'),
    p50: numberField(data, 'p50'),
    p99: numberField(data, 'p99'),
    moe: numberField(data, 'moe'),
    rme: numberField(data, 'rme'),
    samples: numberField(data, 'samples'),
  }
}

function stringField(data: Readonly<Record<string, unknown>>, name: string): string {
  const value = data[name]
  if (typeof value !== 'string') {
    throw new Error(`Benchmark report: "${name}" must be a string`)
  }
  return value
}

function numberField(data: Readonly<Record<string, unknown>>, name: string): number {
  const value = data[name]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Benchmark report: "${name}" must be a number`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
