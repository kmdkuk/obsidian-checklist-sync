# Coding conventions

This project follows the
[Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html). This document
lists only the exceptions, the guide's rules that no tool enforces, the project-specific rules
(structure, Obsidian, mobile) and general practices.

## Exceptions to the guide

- Formatting is Biome's (`biome.json`): no semicolons, single quotes, 2-space indent, 100
  columns. The guide's formatting rules (semicolons, clang-format) do not apply.
- Default exports are allowed only in `src/main.ts` (Obsidian loads the plugin class from it)
  and in root tool config files such as `vitest.config.ts`.
- Files are `snake_case.ts`, as in the guide. Root tool configs keep the names tools expect
  (`esbuild.config.ts`).
- No `enum` at all (the guide allows plain `enum`): `erasableSyntaxOnly` in `tsconfig.json`
  rejects it. Use a union of string literals.
- Plugin code targets ES2021 (`src/tsconfig.json`), so APIs from later editions, such as
  `Array#at()`, `toSorted()` or `Error` `cause`, are not available in `src/`. The lint rules
  that suggest them are off there.

## Guide rules the tools do not enforce

- No `#private` fields; use `private`.
- Multi-line comments use `//`, not `/* */`.
- `CONSTANT_CASE` for global constants.
- Type aliases must not include `| null` or `| undefined`.
- For naming of everything else, follow the guide's naming rules.

## What the tools enforce

`.oxlintrc.json`, `tsconfig.json` and `biome.json` hold the rules; they are not repeated here.
Never disable a rule inline (see [AGENTS.md](../AGENTS.md)).

## Code structure

- Keep sync logic (parsing, diffing, ID handling) in plain modules that do not import
  `obsidian`, so Vitest can test them without Obsidian.
- Obsidian API calls live in thin layers: the plugin class, commands and event handlers.
- Tests sit next to the source as `*.test.ts`.

## Errors

Throw `Error` with a message that says what failed. Show the user a `Notice` only for things they
can act on; otherwise log with `console.error`.

## Comments

English. Explain why, not what. Add doc comments to exported functions and types.

## General practices

Tools cannot check these.

- One responsibility per module and per function; split before a function needs a comment per
  block.
- Prefer pure functions and immutable data (`readonly`, `ReadonlyArray`, new objects over
  mutation) for sync logic; keep side effects at the edges.
- Make invalid states unrepresentable: use discriminated unions instead of boolean flags and
  optional fields that depend on each other.
- Return `undefined` for "not found"; throw for broken invariants; do not mix both for the same
  case. Do not swallow errors silently.
- Avoid premature abstraction: no helper or generic until two real uses need it.
- Tests: one behavior per test, named by the behavior; cover edge cases (empty, nested,
  malformed input); no shared mutable state between tests; no Obsidian runtime in unit tests.
- Dependencies: add a package only when it saves real work; prefer Web APIs and small code.
- Keep diffs focused: no drive-by refactors in feature PRs.

## Obsidian guidelines

From the [plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines).
"(enforced)" marks what Oxlint checks.

- Use `this.app`, not the global `app`. (enforced)
- Console: only errors by default. (enforced: `no-console` allows warn, error and debug)
- No `innerHTML`, `outerHTML` or `insertAdjacentHTML`; build DOM with `createEl()`,
  `createDiv()` and `createSpan()`, and clear with `el.empty()`. (enforced)
- No inline styles (`el.style.*`); use CSS classes and Obsidian CSS variables
  (`var(--text-normal)`).
- Release resources on unload: use `registerEvent()`, `registerDomEvent()`,
  `registerInterval()` and `addCommand()`. Do not detach leaves in `onunload`.
- Commands: no default hotkeys; use `callback`, `checkCallback`, `editorCallback` or
  `editorCheckCallback` to match the command.
- Workspace: no `workspace.activeLeaf` (enforced); use `getActiveViewOfType(MarkdownView)` or
  `workspace.activeEditor?.editor`. Do not keep references to custom views.
- Vault: edit the active note through the Editor; edit background notes with `Vault.process`, not
  `Vault.modify`; use `FileManager.processFrontMatter` for frontmatter; prefer the Vault API over
  `vault.adapter`; find files with `getFileByPath` or `getAbstractFileByPath` plus `instanceof`,
  not by scanning `getFiles()`; pass built paths through `normalizePath()`.
- UI text: sentence case. Settings headings use `new Setting(el).setHeading()`, have no
  "settings" in them, and the top general section has no heading.
- Mobile: no regex lookbehind (`(?<=` or `(?<!`); older iOS does not support it.
- Prefer `async`/`await` over `.then()` chains.

## Mobile

No Node.js built-ins or globals in `src/` (enforced, see [development.md](development.md)). Use
Web APIs, such as `crypto.randomUUID()`.
