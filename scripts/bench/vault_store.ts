// Keeps generated vaults on disk, so that later runs skip generating them. Node runs this file
// directly.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, sep } from 'node:path'
import type { VaultParams } from './options.ts'
import { GENERATOR_VERSION, generateNotes } from './vault_generator.ts'

export const VAULT_ROOT = '.bench/vaults'

/** The directory of the vault with these parameters, generated first if it is not there. */
export function ensureVault(
  root: string,
  params: VaultParams,
): { readonly dir: string; readonly reused: boolean } {
  const { notes, checklists, copies } = params
  // The name holds everything the content depends on, so an existing directory can be reused.
  const dir = join(root, `v${GENERATOR_VERSION}-n${notes}-c${checklists}-m${copies}`)
  if (existsSync(dir)) {
    return { dir, reused: true }
  }
  // Renamed only when complete, so that an interrupted run leaves nothing that would be reused.
  const temporary = `${dir}.tmp-${process.pid}`
  rmSync(temporary, { recursive: true, force: true })
  try {
    writeNotes(temporary, params)
    renameSync(temporary, dir)
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true })
    throw error
  }
  return { dir, reused: false }
}

/** Text of every note by its path relative to the vault, with `/`, in path order. */
export function loadVault(dir: string): ReadonlyMap<string, string> {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.md'))
    .map((path) => path.split(sep).join('/'))
    .toSorted()
  return new Map(paths.map((path) => [path, readFileSync(join(dir, path), 'utf8')]))
}

function writeNotes(dir: string, params: VaultParams): void {
  mkdirSync(dir, { recursive: true })
  for (const { path, text } of generateNotes(params)) {
    const file = join(dir, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
}
