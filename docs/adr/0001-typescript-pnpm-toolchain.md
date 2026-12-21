# Build the plugin in TypeScript with pnpm, Oxlint, Biome and Vitest

- Status: Accepted
- Date: 2026-12-21

## Context

This repository will hold an Obsidian plugin. AI agents do much of the work, so the checks must
run as one command, fast, and the same way in every clone, worktree and CI.

## Decision

- Language: TypeScript, with strict type checking (`tsc --noEmit`).
- Package manager: pnpm.
- Lint: Oxlint. Formatting: Biome, with its linter and assist turned off.
- Tests: Vitest.
- Tool versions: aqua (`aqua.yaml`) for Node, pnpm, Lefthook, actionlint and shellcheck; the
  lockfile for the packages in `package.json`.
- Checks: `pnpm check` locally, a Lefthook pre-commit hook on staged files, a Claude Code
  PostToolUse hook on each edited file, and the same checks without rewriting in GitHub Actions.

## Reasons

- Obsidian's plugin API ships as TypeScript type definitions (`obsidian` on npm), and the
  official sample plugin is TypeScript.
- pnpm installs from a content-addressed store, which keeps installs fast in many worktrees.
- Oxlint and Biome are native tools that check a file in well under a second, so they can run
  after every edit. Each file type has a single formatter, and lint rules do not fight
  formatting.
- Vitest runs TypeScript tests without a separate build step.
- aqua pins the non-npm tools per repository, with checksums, for Linux, macOS and Windows.
