# Changelog

## [0.0.3](https://github.com/kmdkuk/obsidian-checklist-sync/compare/0.0.2...0.0.3) - 2026-12-31

### Dependencies
- chore(deps): update dependency oxlint to v1.99.0 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/25
- chore(deps): update dependency @codemirror/view to v6.44.4 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/63
- chore(deps): update dependency @biomejs/biome to v2.6.12 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/64
- chore(deps): update dependency @codemirror/view to v6.44.5 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/65
- chore(deps): update pnpm to v12.31.0 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/66
- chore(deps): update dependency oxlint to v1.100.0 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/68

## [0.0.2](https://github.com/kmdkuk/obsidian-checklist-sync/compare/0.0.1...0.0.2) - 2026-12-23

### Security
- chore: Override vulnerable transitive dev dependencies by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/35
### Features
- feat: Parse and serialize synced checklists and mirrors by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/31
- feat: Hide sync block IDs in Live Preview by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/38
- feat: Index synced checklists across the vault by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/37
- feat: Add a command to make the checklist under the cursor synced by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/42
- feat: Sync check state across copies of a checklist by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/46
- feat: Add a command to unsync the checklist under the cursor by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/50
- feat: Sync item content across copies of a checklist by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/58
### Bug Fixes
- fix: Keep sync writes out of undo in every pane by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/49
### Other Changes
- test: Add end-to-end tests with a real Obsidian by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/27
- ci: Wait for npm releases to age before Renovate updates them by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/33
- chore: Ignore a root data.json and refuse to run E2E with one by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/43
- chore: Close the Orca Setup tab after a successful setup by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/44
- chore: Automerge non-major Renovate updates by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/45
- ci: Group release notes by PR type by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/48
- ci: List security and dependency updates separately by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/53
- feat: Add a local benchmark suite (pnpm bench) by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/51
### Dependencies
- chore(deps): update dependency @codemirror/view to v6.44.3 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/41
- chore(deps): update dependency mocha>glob to v15 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/36
- chore(deps): update dependency aqua to v2.66.7 by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/61

## [0.0.1](https://github.com/kmdkuk/obsidian-checklist-sync/commits/0.0.1) - 2026-12-21

- Configure Renovate by @renovate[bot] in https://github.com/kmdkuk/obsidian-checklist-sync/pull/1
- chore: Set up checks and agent docs for the TypeScript plugin by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/3
- docs: Add ADR for identifying synced checklists and items by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/21
- chore: Add orca.yaml to set up new worktrees by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/23
- feat: Scaffold the Obsidian plugin and set coding conventions by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/24
- ci: Automate releases with tagpr by @kmdkuk in https://github.com/kmdkuk/obsidian-checklist-sync/pull/26
