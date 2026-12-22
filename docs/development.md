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

## End-to-end tests

The end-to-end tests use [WebdriverIO](https://webdriver.io/) with
[wdio-obsidian-service](https://github.com/jesse-r-s-hines/wdio-obsidian-service) to drive a real
Obsidian 1.15.1 (pinned in `e2e/wdio.conf.ts`). Specs are in `e2e/specs/**/*.e2e.ts` and the vault
fixtures in `e2e/vaults/`.

- Run: `pnpm e2e` (builds first). The first run downloads Obsidian into `~/.obsidian-cache`
  (override with `OBSIDIAN_CACHE`).
- A display is needed. On headless Linux, use
  `xvfb-run --auto-servernum --server-args='-screen 0 1280x1024x24' pnpm e2e`.
- Run one spec: `pnpm build && pnpm exec wdio run e2e/wdio.conf.ts --spec e2e/specs/<file>`.
- New specs: the plugin starts disabled. Enable it in `before` with
  `obsidianPage.enablePlugin('checklist-sync')`.
- Debug: tests run on a temporary copy of the vault. Set `logLevel` to `info` or `debug` in the
  config, or pass `--logLevel debug`. The mocha timeout is 60 s.

`pnpm check` does not run these tests; CI runs them in the `e2e` job. There are no retries: fix a
flaky test.

## Benchmarks

`pnpm bench` measures the performance of the plugin's own code, to compare before and after a
change. The parser, the index and the sync run on generated vaults with a fake in place of
Obsidian, so the times do not include Obsidian's file or editor work.

```sh
pnpm bench                                             # 1000, 10000 and 50000 notes, all scenarios
pnpm bench --notes 10000
pnpm bench --notes 1000,10000 --scenario parse,full-sync
pnpm bench --notes 10000 --checklists 200 --copies 10  # N checklists x M notes
pnpm bench --save .bench/before.json
pnpm bench:compare .bench/before.json .bench/after.json
```

| Option         | Meaning                                            | Default                 |
| -------------- | -------------------------------------------------- | ----------------------- |
| `--notes`      | Vault sizes, comma separated                       | `1000,10000,50000`      |
| `--checklists` | Number of synced checklists in each vault          | notes / 100, at least 1 |
| `--copies`     | Copies of each checklist, each in its own note     | 5                       |
| `--scenario`   | Scenarios to run, comma separated                  | all                     |
| `--save`       | Also write the results to this file, for comparing |                         |

| Scenario       | What one run does                                                          |
| -------------- | -------------------------------------------------------------------------- |
| `parse`        | Parse every note                                                           |
| `index-build`  | Build the index of the whole vault                                         |
| `index-paths`  | Find the notes that hold the IDs of one checklist                          |
| `index-list`   | List all checklists                                                        |
| `note-change`  | Update the index for one changed note                                      |
| `full-sync`    | The first sync after startup, on a vault that is already in sync           |
| `state-change` | Check one item and sync it to the other copies and the mirror of that item |

The vaults are generated on first use in `.bench/vaults/` and reused after that. They are read into
memory before measuring, so disk reads are not measured. Delete `.bench/` to remove them and the
saved results.

To compare a change:

1. Stop other work on the machine.
2. On the old code, run `pnpm bench --save .bench/before.json`.
3. On the new code, on the same machine, run `pnpm bench --save .bench/after.json`.
4. Run `pnpm bench:compare .bench/before.json .bench/after.json`.

`within noise` means the difference of the means is no larger than the two margins of error added.
It only covers the variation within one run, not the variation from one run to the next, so repeat
the runs before you trust a small difference.

The benchmarks do not run in CI: times on shared runners vary too much to compare.

## Mobile compatibility

Obsidian on mobile has no Node.js. Do not import Node.js built-ins in `src/`: Oxlint and the
build fail on them, and `src/tsconfig.json` has no Node types. Use Web APIs instead, such as
`crypto.randomUUID()`.

## Release

[tagpr](https://github.com/Songmu/tagpr) keeps a release PR open on main
(`.github/workflows/tagpr.yaml`, configured in `.tagpr`). The PR bumps the version in
`manifest.json` and `package.json`, adds it to `versions.json` (`scripts/update_versions.ts`) and
updates `CHANGELOG.md`.

- Next version: patch by default. For a minor or major release, label the release PR
  `tagpr:minor` or `tagpr:major`, then run the `tagpr` workflow from the Actions tab (Run workflow
  on main) or wait for the next push to main; the label alone does not update the PR. Merge only
  after the PR shows the new version.
- You can also edit the version by hand in the release PR (tagpr reads `manifest.json` at merge).
  Then update `manifest.json`, `package.json` and `versions.json` together (remove the key tagpr
  added and add the new one): `postVersionCommand` does not run on a manual edit.
- To change `minAppVersion`, edit `manifest.json` in a normal PR; the next release records it in
  `versions.json`.
- CI on the release PR does not start by itself (the PR is opened with `GITHUB_TOKEN`); approve
  the pending workflow run in the Actions tab.
- Merging the PR creates the tag `X.Y.Z` (no `v`: Obsidian requires the tag to equal the manifest
  version) and a release with `main.js`, `manifest.json` and `styles.css` (if present).
- If the upload fails, use "Re-run failed jobs" (the `release` job only); it is safe to retry.
  "Re-run all jobs" runs tagpr again too: it recovers the existing tag while the release is still a
  draft, but fails once the release is published.
- Release notes are grouped by PR label (`.github/release.yml`), in this order: `security` is
  Security, `enhancement` is Features, `bug` is Bug Fixes, everything else is Other Changes, and
  `dependencies` is Dependencies. Renovate labels its own PRs (`renovate.json`), with `security`
  added when it fixes a vulnerability. Label other PRs when you open them; before merging the
  release PR, check that no PR is missing its label.
- Required repository setting: Settings > Actions > General > "Allow GitHub Actions to create and
  approve pull requests".

Later issues add developer docs to this file.
