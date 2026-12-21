// PostToolUse hook: fixes and formats the TypeScript or JavaScript file that was just edited,
// and tells Claude only what is left. Commits (lefthook.yml) and CI check everything again.
// Node runs this file directly (type stripping), so use only erasable TypeScript syntax.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'

/** Stop before the timeout in settings.json: Claude Code discards the output of a hook it stops. */
const timeoutMs = Number(process.env.LINT_EDITED_TIMEOUT_MS)
const deadline = Date.now() + (Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 20_000)

/** Run with this Node, not the .cmd shims in node_modules/.bin, so it works on Windows too. */
const TOOLS = {
  oxlint: 'node_modules/oxlint/bin/oxlint',
  biome: 'node_modules/@biomejs/biome/bin/biome',
} as const

const EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])

/** Claude Code reads this from stdout when the hook exits with 0. */
function tellClaude(additionalContext: string): never {
  console.log(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }),
  )
  process.exit(0)
}

function git(cwd: string, ...args: string[]): string | undefined {
  const { status, stdout } = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return status === 0 ? stdout.trim() : undefined
}

/** The same for a repository and all of its worktrees. */
function repositoryOf(dir: string): string | undefined {
  const path = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  // symlinks such as macOS /var -> /private/var
  return path && realpathSync.native(path)
}

/** The edited file's path from the hook input, or '' if the input has none. */
function editedFilePath(input: unknown): string {
  if (typeof input !== 'object' || input === null || !('tool_input' in input)) {
    return ''
  }
  const toolInput = input.tool_input
  if (typeof toolInput !== 'object' || toolInput === null || !('file_path' in toolInput)) {
    return ''
  }
  return typeof toolInput.file_path === 'string' ? toolInput.file_path : ''
}

const file = resolve(editedFilePath(JSON.parse(readFileSync(0, 'utf8')) as unknown))
if (!EXTENSIONS.has(extname(file)) || !existsSync(file)) {
  process.exit(0)
}

// Skip files outside this repository. CLAUDE_PROJECT_DIR keeps pointing at the original checkout
// after Claude enters a worktree, so compare repositories, and run in the edited file's checkout.
const repository = repositoryOf(dirname(file))
if (!repository) {
  process.exit(0)
}
if (repository !== repositoryOf(process.env.CLAUDE_PROJECT_DIR ?? process.cwd())) {
  process.exit(0)
}
const root = git(dirname(file), 'rev-parse', '--show-toplevel')
// inside .git there is no working tree
if (!root) {
  process.exit(0)
}
// dependencies and build output
if (git(root, 'check-ignore', '--quiet', file) !== undefined) {
  process.exit(0)
}

/** Runs a tool of the checkout the file is in. Returns what it reports, or '' if all is well. */
const run = (tool: keyof typeof TOOLS, ...args: string[]): string => {
  const script = join(root, TOOLS[tool])
  if (!existsSync(script)) {
    tellClaude(`${file} was not linted: ${TOOLS[tool]} is missing. Run \`pnpm bootstrap\`.`)
  }
  const { status, signal, stdout, stderr, error } = spawnSync(
    process.execPath,
    [script, ...args, file],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: Math.max(1, deadline - Date.now()),
    },
  )
  if (error) {
    const reason =
      (error as NodeJS.ErrnoException).code === 'ETIMEDOUT'
        ? 'took too long'
        : `failed: ${error.message}`
    tellClaude(`${file} was not fully linted: ${tool} ${reason}. Run \`pnpm check\`.`)
  }
  if (status === 0) {
    return ''
  }
  // Report the tool's own output first: stderr may hold only noise.
  const output = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n')
  return output || `${tool} exited with ${status ?? signal}`
}

const lintFlags = ['--deny-warnings', '--format=agent', '--no-error-on-unmatched-pattern']
run('oxlint', '--fix', ...lintFlags)
const formatProblem = run('biome', 'format', '--write', '--no-errors-on-unmatched')
// Check after formatting, so the reported lines match the file Claude sees next.
const left = run('oxlint', ...lintFlags)

const problems = [left, formatProblem].filter(Boolean).join('\n\n')
if (problems) {
  tellClaude(
    `Problems left in ${file} after automatic fixes. Fix the code, do not disable the rules:\n\n${problems}`,
  )
}
