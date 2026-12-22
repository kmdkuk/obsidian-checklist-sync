import { describe, expect, test } from 'vitest'
import { StateSync } from '../../src/state_sync.js'
import { EMPTY_BASE } from '../../src/sync_base.js'
import { FakeVault } from './fake_vault.js'

function list(state: string): string {
  return `- [${state}] Passport ^ci-a\n\n^ck-a\n`
}

describe('FakeVault', () => {
  test('carries an edit to every copy and mirror and keeps the index current', async () => {
    const vault = new FakeVault(
      new Map([
        ['a.md', list(' ')],
        ['b.md', list(' ')],
        ['c.md', '- [ ] Passport ^ci-a\n'],
      ]),
    )
    await vault.build()
    const sync = new StateSync(vault.syncIo, EMPTY_BASE)
    await sync.syncAll()

    await vault.edit('a.md', list('x'))
    await sync.noteChanged('a.md')

    expect(vault.text('b.md')).toBe(list('x'))
    expect(vault.text('c.md')).toBe('- [x] Passport ^ci-a\n')
    expect(vault.index.occurrences('ci-a').map(({ content }) => content.state)).toStrictEqual([
      'x',
      'x',
      'x',
    ])
    expect(vault.writeCount).toBe(2)
    expect(vault.notices).toStrictEqual([])
  })
})
