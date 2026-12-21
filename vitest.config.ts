import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', '.claude/hooks/**/*.test.ts'],
    // Vitest does not read .gitignore: keep Claude Code worktrees out.
    exclude: [...configDefaults.exclude, '.claude/worktrees/**'],
  },
})
