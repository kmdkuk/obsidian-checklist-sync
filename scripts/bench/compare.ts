// `pnpm bench:compare`: prints what changed between two runs saved with `pnpm bench --save`.
import { readFileSync } from 'node:fs'
import { USAGE, withoutSeparator } from './options.ts'
import { type BenchReport, comparisonTable, reportFromJson } from './results.ts'

function readReport(path: string): BenchReport {
  return reportFromJson(readFileSync(path, 'utf8'))
}

function main(): void {
  const args = withoutSeparator(process.argv.slice(2))
  const [before, after] = args
  if (args.length !== 2 || before === undefined || after === undefined) {
    console.error(USAGE)
    process.exitCode = 1
    return
  }
  try {
    console.log(comparisonTable(readReport(before), readReport(after)))
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
    process.exitCode = 1
  }
}

if (import.meta.main) {
  main()
}
