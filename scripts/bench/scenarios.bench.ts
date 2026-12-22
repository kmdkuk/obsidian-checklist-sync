// What `pnpm bench` measures: the plugin's own code on a generated vault. run.ts starts it.
import { basename } from 'node:path'
import { afterAll, type Bench, beforeAll, describe, expect, inject, test } from 'vitest'
import { ChecklistIndex } from '../../src/checklist_index.js'
import { parseNote } from '../../src/checklist_parser.js'
import { IndexUpdater } from '../../src/index_updater.js'
import { StateSync } from '../../src/state_sync.js'
import { applyStateEdits, itemLines, stateEdits } from '../../src/state_writer.js'
import { EMPTY_BASE } from '../../src/sync_base.js'
import type { BenchVault } from './context.ts'
import { FakeVault } from './fake_vault.js'
import type { Scenario, VaultParams } from './options.ts'
import { loadVault } from './vault_store.ts'

const RUN_OPTIONS = {
  time: 1000,
  iterations: 10,
  warmup: true,
  warmupTime: 200,
  warmupIterations: 2,
}

interface Loaded {
  readonly notes: ReadonlyMap<string, string>
  readonly params: VaultParams
}

/** The copy the single-note scenarios work on: the first one in path order. */
interface Target {
  readonly path: string
  /** Its checklist ID and item IDs. */
  readonly ids: ReadonlySet<string>
  readonly firstItemId: string
}

function findTarget(notes: ReadonlyMap<string, string>): Target {
  for (const [path, text] of notes) {
    const copy = /^\^ck-/m.test(text) ? parseNote(text).checklists[0] : undefined
    const ids = copy?.items.flatMap(({ id }) => (id === undefined ? [] : [id])) ?? []
    const [firstItemId] = ids
    if (copy && firstItemId !== undefined) {
      return { path, ids: new Set([copy.id, ...ids]), firstItemId }
    }
  }
  throw new Error('The vault has no synced checklist')
}

async function indexedVault(notes: ReadonlyMap<string, string>): Promise<FakeVault> {
  const vault = new FakeVault(notes)
  await vault.build()
  return vault
}

async function benchParse(bench: Bench, { notes, params }: Loaded): Promise<void> {
  const texts = Array.from(notes.values())
  let copies = 0
  await bench('parse', () => {
    copies = 0
    for (const text of texts) {
      copies += parseNote(text).checklists.length
    }
  }).run(RUN_OPTIONS)
  expect(copies).toBe(params.checklists * params.copies)
}

async function benchIndexBuild(bench: Bench, { notes, params }: Loaded): Promise<void> {
  const vault = new FakeVault(notes)
  let index = new ChecklistIndex()
  await bench('index-build', async () => {
    index = new ChecklistIndex()
    await new IndexUpdater(vault.noteSource, index).build()
  }).run(RUN_OPTIONS)
  expect(index.listChecklists()).toHaveLength(params.checklists)
}

async function benchIndexPaths(bench: Bench, { notes, params }: Loaded): Promise<void> {
  const { index } = await indexedVault(notes)
  const { ids } = findTarget(notes)
  let paths: readonly string[] = []
  await bench('index-paths', () => {
    paths = index.pathsWith(ids)
  }).run(RUN_OPTIONS)
  // The copies and the mirror of the checklist's first item.
  expect(paths).toHaveLength(params.copies + 1)
}

async function benchIndexList(bench: Bench, { notes, params }: Loaded): Promise<void> {
  const { index } = await indexedVault(notes)
  let count = 0
  await bench('index-list', () => {
    count = index.listChecklists().length
  }).run(RUN_OPTIONS)
  expect(count).toBe(params.checklists)
}

async function benchNoteChange(bench: Bench, { notes, params }: Loaded): Promise<void> {
  const vault = await indexedVault(notes)
  const { path } = findTarget(notes)
  const text = vault.text(path)
  // The same text with a newer time: the index reads and parses the note again.
  await bench('note-change', async () => {
    await vault.edit(path, text)
  }).run(RUN_OPTIONS)
  expect(vault.index.listChecklists()).toHaveLength(params.checklists)
}

async function benchFullSync(bench: Bench, { notes }: Loaded): Promise<void> {
  const vault = await indexedVault(notes)
  let sync = new StateSync(vault.syncIo, EMPTY_BASE)
  await bench('full-sync', async () => {
    sync = new StateSync(vault.syncIo, EMPTY_BASE)
    await sync.syncAll()
  }).run(RUN_OPTIONS)
  // StateSync only logs its errors, so a failed sync shows in the result alone.
  expect(sync.base.items.size).toBeGreaterThan(0)
  expect(vault.writeCount).toBe(0)
  expect(vault.notices).toStrictEqual([])
}

async function benchStateChange(bench: Bench, { notes }: Loaded): Promise<void> {
  const vault = await indexedVault(notes)
  const { path, ids, firstItemId } = findTarget(notes)
  const sync = new StateSync(vault.syncIo, EMPTY_BASE)
  await sync.syncAll()
  const toggleFirstItem = async (): Promise<void> => {
    const text = vault.text(path)
    const state = firstItemState(text, firstItemId) === ' ' ? 'x' : ' '
    const edits = stateEdits(text, new Map([[firstItemId, state]]))
    await vault.edit(path, applyStateEdits(text, edits))
  }
  await bench('state-change', { beforeEach: toggleFirstItem }, async () => {
    await sync.noteChanged(path)
  }).run(RUN_OPTIONS)
  const states = vault.index
    .pathsWith(ids)
    .map((each) => firstItemState(vault.text(each), firstItemId))
  expect(new Set(states)).toStrictEqual(new Set([firstItemState(vault.text(path), firstItemId)]))
  expect(vault.writeCount).toBeGreaterThan(0)
  expect(vault.notices).toStrictEqual([])
}

function firstItemState(text: string, itemId: string): string | undefined {
  return itemLines(parseNote(text)).find(({ id }) => id === itemId)?.content.state
}

const RUNNERS: Readonly<Record<Scenario, (bench: Bench, loaded: Loaded) => Promise<void>>> = {
  parse: benchParse,
  'index-build': benchIndexBuild,
  'index-paths': benchIndexPaths,
  'index-list': benchIndexList,
  'note-change': benchNoteChange,
  'full-sync': benchFullSync,
  'state-change': benchStateChange,
}

function describeVault({ dir, params }: BenchVault, scenarios: readonly Scenario[]): void {
  // run.ts takes the vault and the scenario of a result from these two names.
  describe.for([basename(dir)])('%s', () => {
    let notes: ReadonlyMap<string, string> = new Map()
    beforeAll(() => {
      notes = loadVault(dir)
    })
    // Released, so that a large vault does not stay in memory while the next one is measured.
    afterAll(() => {
      notes = new Map()
    })
    test.for(scenarios)('%s', async (scenario, { bench }) => {
      // The assertions are in the runner of each scenario.
      expect.hasAssertions()
      await RUNNERS[scenario](bench, { notes, params })
    })
  })
}

for (const vault of inject('benchVaults')) {
  describeVault(vault, inject('benchScenarios'))
}
