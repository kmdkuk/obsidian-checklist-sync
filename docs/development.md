# Development

## Setup

Run `aqua i -l && pnpm bootstrap` once in every clone and worktree. See
[AGENTS.md](../AGENTS.md) for the checks.

## Build

- `pnpm build`: production build (minified, no source map). Writes `main.js`.
- `pnpm dev`: watch mode with an inline source map. Rebuilds `main.js` on every change.

`main.js` is ignored by git; it is released as an asset.

## Load the plugin into a test vault

The plugin folder is `<vault>/.obsidian/plugins/checklist-sync/`. It needs `main.js` and
`manifest.json`.

- Option A: symlink the repository's `main.js` and `manifest.json` into the folder
  (`ln -s` on Linux and macOS; `mklink` on Windows needs administrator rights or developer mode).
- Option B: copy both files after each build.

Then in Obsidian: Settings → Community plugins → turn off Restricted mode → enable
"Checklist Sync". Reload Obsidian (or the plugin) after a rebuild.

## Mobile compatibility

Obsidian on mobile has no Node.js. Do not import Node.js built-ins in `src/`: Oxlint and the
build fail on them, and `src/tsconfig.json` has no Node types. Use Web APIs instead, such as
`crypto.randomUUID()`.

Later issues add developer docs to this file.
