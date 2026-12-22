import { describe, expect, test } from 'vitest'
import { parseBenchArgs, SCENARIOS, withoutSeparator } from './options.ts'

describe('parseBenchArgs', () => {
  test('uses three vault sizes and every scenario by default', () => {
    expect(parseBenchArgs([])).toStrictEqual({
      vaults: [
        { notes: 1000, checklists: 10, copies: 5 },
        { notes: 10_000, checklists: 100, copies: 5 },
        { notes: 50_000, checklists: 500, copies: 5 },
      ],
      scenarios: SCENARIOS,
    })
  })

  test('accepts the arguments with and without a leading --', () => {
    expect(parseBenchArgs(['--', '--notes', '100'])).toStrictEqual(
      parseBenchArgs(['--notes', '100']),
    )
  })

  test('splits comma lists and removes duplicates', () => {
    const options = parseBenchArgs([
      '--notes',
      '100,200,100',
      '--scenario',
      'parse,full-sync,parse',
    ])

    expect(options.vaults.map(({ notes }) => notes)).toStrictEqual([100, 200])
    expect(options.scenarios).toStrictEqual(['parse', 'full-sync'])
  })

  test('takes checklists, copies and the file to save to', () => {
    const args = ['--notes', '3000', '--checklists', '200', '--copies', '10', '--save', 'a.json']

    expect(parseBenchArgs(args)).toStrictEqual({
      vaults: [{ notes: 3000, checklists: 200, copies: 10 }],
      scenarios: SCENARIOS,
      savePath: 'a.json',
    })
  })

  test('gives a small vault one checklist', () => {
    expect(parseBenchArgs(['--notes', '50']).vaults).toStrictEqual([
      { notes: 50, checklists: 1, copies: 5 },
    ])
  })

  test.each([
    { args: ['--unknown'] },
    { args: ['extra'] },
    { args: ['--notes', 'abc'] },
    { args: ['--notes', '1.5'] },
    { args: ['--notes', '0'] },
    { args: ['--notes', ''] },
    { args: ['--notes', '100,'] },
    { args: ['--copies', '0'] },
    { args: ['--checklists', 'x'] },
    { args: ['--scenario', 'nothing'] },
    { args: ['--scenario', ''] },
    { args: ['--save', ''] },
  ])('rejects $args', ({ args }) => {
    expect(() => parseBenchArgs(args)).toThrow(Error)
  })

  test('rejects more copies and mirrors than notes, naming the three values', () => {
    expect(() => parseBenchArgs(['--notes', '11', '--checklists', '2'])).toThrow(
      /--checklists 2 .*--copies 5 .*--notes 11/,
    )
  })
})

describe('withoutSeparator', () => {
  test('removes only the first leading --', () => {
    expect(withoutSeparator(['--', '--', 'a'])).toStrictEqual(['--', 'a'])
  })
})
