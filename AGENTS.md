# obsidian-checklist-sync

An Obsidian plugin, written in TypeScript.

## Setup and verification

- Setup: `aqua i -l && pnpm bootstrap`. Installs the tools in `aqua.yaml`, the packages and the
  git hooks. Run it once in every clone and worktree; it is safe to run again.
- Verify: `pnpm check`. Fixes lint and formatting, then lints workflows, typechecks, tests and builds
  (`pnpm build`).
  **It rewrites files in the working tree.** CI runs the same checks without rewriting
  (`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`).
- End-to-end: `pnpm e2e` runs the tests against a real Obsidian (slow, needs a display; see
  `docs/development.md`). Not part of `pnpm check`; run it when a change affects behavior inside
  Obsidian.
- Benchmarks: `pnpm bench` measures performance on generated vaults, and `pnpm bench:compare`
  compares two saved runs (see `docs/development.md`). Neither is part of `pnpm check` or CI.
- `docs/development.md` explains building the plugin and loading it into a test vault.

Run `pnpm check` before you report work as done. Write tests for new behavior.

If a git hook (Lefthook) fails, do not bypass it with `--no-verify`; fix the cause (PATH etc.).

## Rules

- Commits, PRs, issues, docs and code comments are in English.
- Use pnpm only (not npm, npx or yarn). Tools outside package.json go in `aqua.yaml`. Keep
  `packageManager` in package.json at the same pnpm version as `aqua.yaml`.
- Do not hide lint, type or test errors by disabling rules, skipping tests or removing
  features. Fix the code. To loosen a rule, write the reason in the config file.
- Do not edit generated files by hand: `pnpm-lock.yaml` (`pnpm install`) and
  `aqua-checksums.json` (`aqua update-checksum --prune`).

## Docs

- Read `docs/coding-conventions.md` before writing code (Google TypeScript Style Guide, with
  exceptions).
- Before changing the design, read the related ADRs in `docs/adr/`.
