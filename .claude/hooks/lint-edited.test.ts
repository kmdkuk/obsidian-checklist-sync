import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const hook = join(import.meta.dirname, 'lint-edited.ts')

/** Runs the hook as Claude Code does after editing `file`. */
function runHook(file: string) {
  const { status, stdout } = spawnSync(process.execPath, [hook], {
    cwd: root,
    input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: file } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    encoding: 'utf8',
  })
  return { status, stdout }
}

describe('lint-edited hook', () => {
  let dir: string

  beforeEach(() => {
    // inside the repository and not git-ignored, like a file Claude edits
    dir = mkdtempSync(join(root, 'tmp-lint-edited-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('fixes and formats a file silently', () => {
    const file = join(dir, 'fixable.ts')
    writeFileSync(file, 'export const s: String = "a";;\n')

    const { status, stdout } = runHook(file)

    expect(status).toBe(0)
    expect(stdout).toBe('')
    expect(readFileSync(file, 'utf8')).toBe("export const s: string = 'a'\n")
  })

  it('reports what it cannot fix, as additional context', () => {
    const file = join(dir, 'unfixable.ts')
    writeFileSync(file, 'export function f() {\n  debugger\n}\n')

    const { status, stdout } = runHook(file)

    expect(status).toBe(0)
    const output = JSON.parse(stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string }
    }
    expect(output.hookSpecificOutput.hookEventName).toBe('PostToolUse')
    expect(output.hookSpecificOutput.additionalContext).toContain('no-debugger')
  })

  it('skips files that are not TypeScript or JavaScript', () => {
    const file = join(dir, 'notes.md')
    const text = '#   Untouched\n'
    writeFileSync(file, text)

    expect(runHook(file)).toEqual({ status: 0, stdout: '' })
    expect(readFileSync(file, 'utf8')).toBe(text)
  })

  it('skips files outside the repository', () => {
    const outside = mkdtempSync(join(tmpdir(), 'lint-edited-'))
    const file = join(outside, 'outside.ts')
    const text = 'export const s: String = "a";;\n'
    writeFileSync(file, text)

    try {
      expect(runHook(file)).toEqual({ status: 0, stdout: '' })
      expect(readFileSync(file, 'utf8')).toBe(text)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})
