import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { generateNotes } from './vault_generator.ts'
import { ensureVault, loadVault } from './vault_store.ts'

const PARAMS = { notes: 20, checklists: 1, copies: 2 }

describe('ensureVault', () => {
  let root = ''
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bench-vault-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('writes the generated notes', () => {
    const { dir, reused } = ensureVault(root, PARAMS)

    expect(reused).toBe(false)
    expect(Array.from(loadVault(dir))).toStrictEqual(
      generateNotes(PARAMS).map(({ path, text }) => [path, text]),
    )
  })

  test('reuses a vault without writing it again', () => {
    const { dir } = ensureVault(root, PARAMS)
    const note = join(dir, 'notes/000/note-000000.md')
    writeFileSync(note, 'changed')
    const { mtimeMs } = statSync(note)

    expect(ensureVault(root, PARAMS)).toStrictEqual({ dir, reused: true })
    expect(statSync(note).mtimeMs).toBe(mtimeMs)
    expect(loadVault(dir).get('notes/000/note-000000.md')).toBe('changed')
  })

  test('uses another directory for other parameters', () => {
    const first = ensureVault(root, PARAMS)
    const second = ensureVault(root, { ...PARAMS, copies: 3 })

    expect(second.reused).toBe(false)
    expect(second.dir).not.toBe(first.dir)
  })

  test('does not reuse a vault that was left half written', () => {
    const leftover = join(root, 'v1-n20-c1-m2.tmp-1')
    mkdirSync(leftover)

    const { dir, reused } = ensureVault(root, PARAMS)

    expect(reused).toBe(false)
    expect(loadVault(dir).size).toBe(PARAMS.notes)
    expect(readdirSync(root)).toHaveLength(2)
  })
})
