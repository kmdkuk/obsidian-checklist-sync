// What run.ts hands to the benchmark file through Vitest.
import type { Scenario, VaultParams } from './options.ts'

/** A generated vault on disk and the size it was generated with. */
export interface BenchVault {
  readonly dir: string
  readonly params: VaultParams
}

declare module 'vitest' {
  export interface ProvidedContext {
    benchVaults: readonly BenchVault[]
    benchScenarios: readonly Scenario[]
  }
}
