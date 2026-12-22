import { describe, expect, test } from 'vitest'
import {
  type BenchEntry,
  type BenchReport,
  compareReports,
  comparisonTable,
  reportFromJson,
  summaryTable,
  toEntry,
} from './results.ts'

const VAULT = { notes: 1000, checklists: 10, copies: 5 }

function entry(scenario: string, mean: number, moe = 0): BenchEntry {
  const latency = { mean, p50: mean, p99: mean, moe, rme: 1, samplesCount: 10 }
  return toEntry({ scenario, vault: VAULT, generatorVersion: 1 }, latency)
}

function report(entries: readonly BenchEntry[], overrides?: Partial<BenchReport>): BenchReport {
  return {
    formatVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    node: 'v26.0.0',
    cpu: 'CPU',
    entries,
    ...overrides,
  }
}

describe('toEntry', () => {
  test('stores an infinite relative margin of error as 0', () => {
    const latency = { mean: 0, p50: 0, p99: 0, moe: 0, rme: Infinity, samplesCount: 1 }

    expect(toEntry({ scenario: 'a', vault: VAULT, generatorVersion: 1 }, latency).rme).toBe(0)
  })
})

describe('compareReports', () => {
  test.each([
    { name: 'slower', before: 10, after: 12, changePercent: 20, withinNoise: false },
    { name: 'faster', before: 10, after: 9, changePercent: -10, withinNoise: false },
    { name: 'noise', before: 10, after: 10.5, changePercent: 5, withinNoise: true },
  ])('reports a $name result', ({ before, after, changePercent, withinNoise }) => {
    const [comparison] = compareReports(
      report([entry('parse', before, 0.3)]),
      report([entry('parse', after, 0.3)]),
    )

    expect(comparison).toMatchObject({ kind: 'both', changePercent, withinNoise })
  })

  test('lists what only one report has, after the rest', () => {
    const comparisons = compareReports(
      report([entry('old', 1), entry('parse', 1)]),
      report([entry('new', 1), entry('parse', 1)]),
    )

    expect(comparisons.map(({ kind }) => kind)).toStrictEqual(['before-only', 'both', 'after-only'])
  })

  test('does not match vaults of another generator version', () => {
    const comparisons = compareReports(
      report([entry('parse', 1)]),
      report([{ ...entry('parse', 1), generatorVersion: 2 }]),
    )

    expect(comparisons.map(({ kind }) => kind)).toStrictEqual(['before-only', 'after-only'])
  })
})

describe('comparisonTable', () => {
  test('shows the change and aligns the columns', () => {
    const table = comparisonTable(
      report([entry('parse', 10), entry('index-build', 0)]),
      report([entry('parse', 12.3), entry('index-build', 1234)]),
    )

    expect(table.split('\n')).toStrictEqual([
      'scenario     notes  checklists  copies   before    after  change  note',
      'parse         1000          10       5  10.0 ms  12.3 ms  +23.0%',
      'index-build   1000          10       5  0.00 ms  1234 ms     n/a',
    ])
  })

  test('warns about another Node, CPU and generator version', () => {
    const table = comparisonTable(
      report([entry('parse', 1)]),
      report([{ ...entry('parse', 1), generatorVersion: 2 }], { node: 'v27.0.0', cpu: 'Other' }),
    )

    expect(table.split('\n').slice(0, 3)).toStrictEqual([
      'Warning: Node differs: v26.0.0 -> v27.0.0',
      'Warning: CPU differs: CPU -> Other',
      'Warning: generator version differs: 1 -> 2',
    ])
  })
})

describe('summaryTable', () => {
  test('shows small and large times', () => {
    const table = summaryTable(report([entry('parse', 0.012_34)]))

    expect(table).toContain('0.0123 ms')
  })
})

describe('reportFromJson', () => {
  test('reads back a saved report', () => {
    const saved = report([entry('parse', 1.5, 0.1)])

    expect(reportFromJson(JSON.stringify(saved))).toStrictEqual(saved)
  })

  test.each([
    { name: 'broken JSON', text: '{' },
    { name: 'another format version', text: '{"formatVersion":2,"entries":[]}' },
    { name: 'no entries', text: '{"formatVersion":1}' },
    {
      name: 'a mean that is not a number',
      text: JSON.stringify(report([{ ...entry('parse', 1), mean: Number.NaN }])),
    },
  ])('rejects $name', ({ text }) => {
    expect(() => reportFromJson(text)).toThrow(Error)
  })
})
