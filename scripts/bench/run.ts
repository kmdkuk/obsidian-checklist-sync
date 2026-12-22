// `pnpm bench`: prepares the vaults, runs scenarios.bench.ts in Vitest and prints the results.
// Vitest 5 cannot write or compare results itself, so this does.
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { basename, dirname } from 'node:path'
import { startVitest } from 'vitest/node'
import type { BenchVault } from './context.ts'
import { type BenchOptions, parseBenchArgs, SCENARIOS, USAGE } from './options.ts'
import { type BenchEntry, type BenchReport, summaryTable, toEntry } from './results.ts'
import { GENERATOR_VERSION } from './vault_generator.ts'
import { ensureVault, VAULT_ROOT } from './vault_store.ts'

type Vitest = Awaited<ReturnType<typeof startVitest>>

function prepareVaults({ vaults }: BenchOptions): readonly BenchVault[] {
  return vaults.map((params) => {
    const { dir, reused } = ensureVault(VAULT_ROOT, params)
    console.log(`${reused ? 'reused' : 'generated'} ${dir}`)
    return { dir, params }
  })
}

function collectEntries(vitest: Vitest, vaults: readonly BenchVault[]): readonly BenchEntry[] {
  const byName = new Map(vaults.map(({ dir, params }) => [basename(dir), params]))
  const tests = vitest.state
    .getTestModules()
    .flatMap((module) => Array.from(module.children.allTests()))
  return tests.flatMap((testCase) => {
    const scenario = SCENARIOS.find((name) => name === testCase.name)
    const vault = testCase.parent.type === 'suite' ? byName.get(testCase.parent.name) : undefined
    const latency = testCase.benchmarks()[0]?.tasks[0]?.latency
    return scenario && vault && latency
      ? [toEntry({ scenario, vault, generatorVersion: GENERATOR_VERSION }, latency)]
      : []
  })
}

/** Undefined if a benchmark failed or gave no result. */
async function measure(
  options: BenchOptions,
  vaults: readonly BenchVault[],
): Promise<readonly BenchEntry[] | undefined> {
  const vitest = await startVitest([], {
    config: false,
    include: [],
    benchmark: {
      enabled: true,
      include: ['scripts/bench/**/*.bench.ts'],
      // By default every use of an import is counted in a Map to warn about slow ones, which
      // distorts the times.
      suppressExportGetterWarnings: true,
    },
    provide: { benchVaults: vaults, benchScenarios: options.scenarios },
    reporters: ['dot'],
    watch: false,
    // Loading and syncing a large vault takes longer than the default limits.
    testTimeout: 0,
    hookTimeout: 0,
  })
  try {
    const entries = collectEntries(vitest, vaults)
    const expected = vaults.length * options.scenarios.length
    // Vitest sets the exit code when a test or hook fails.
    return process.exitCode !== 1 && entries.length === expected ? entries : undefined
  } finally {
    await vitest.close()
  }
}

async function run(options: BenchOptions): Promise<void> {
  const { savePath } = options
  // Before measuring, so that a wrong path does not fail only after minutes.
  if (savePath !== undefined) {
    mkdirSync(dirname(savePath), { recursive: true })
  }
  const vaults = prepareVaults(options)
  const entries = await measure(options, vaults)
  if (!entries) {
    console.error('Benchmarks failed or gave incomplete results; nothing was saved.')
    process.exitCode = 1
    return
  }
  const report: BenchReport = {
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    node: process.version,
    cpu: cpus()[0]?.model ?? 'unknown',
    entries,
  }
  console.log(`\n${summaryTable(report)}`)
  if (savePath !== undefined) {
    writeFileSync(savePath, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`\nSaved ${savePath}`)
  }
}

async function main(): Promise<void> {
  let options: BenchOptions
  try {
    options = parseBenchArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
    process.exitCode = 1
    return
  }
  await run(options)
}

if (import.meta.main) {
  await main()
}
