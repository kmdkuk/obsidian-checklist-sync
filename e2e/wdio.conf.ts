// End-to-end tests against a real Obsidian; see docs/development.md.
// Relative paths are resolved from this file's directory.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

// Pinned to the latest release at setup; bump deliberately. Testing minAppVersion as a matrix is
// a later task.
const OBSIDIAN_VERSION = '1.15.1'

// Outside the repository so that every worktree shares the downloads; same default as
// obsidian-launcher.
const ENV_CACHE_DIR = process.env['OBSIDIAN_CACHE']
const CACHE_DIR =
  ENV_CACHE_DIR !== undefined && ENV_CACHE_DIR !== ''
    ? ENV_CACHE_DIR
    : path.join(os.homedir(), '.obsidian-cache')

// obsidian-launcher installs the plugin from the repository root and copies data.json if it
// exists, which would change the plugin's settings and state in the test vault.
const ROOT_DATA_JSON = path.resolve(import.meta.dirname, '..', 'data.json')
if (fs.existsSync(ROOT_DATA_JSON)) {
  throw new Error(
    `${ROOT_DATA_JSON} would be copied into the E2E test vault. Move or delete it, then rerun.`,
  )
}

export const config: WebdriverIO.Config = {
  runner: 'local',
  framework: 'mocha',
  specs: ['./specs/**/*.e2e.ts'],
  maxInstances: 1,
  capabilities: [
    {
      browserName: 'obsidian',
      'wdio:obsidianOptions': {
        appVersion: OBSIDIAN_VERSION,
        installerVersion: OBSIDIAN_VERSION,
        // Disabled so that the load test can enable it while collecting errors, which catches
        // errors from onload. Other specs enable it in their before hook with
        // obsidianPage.enablePlugin.
        plugins: [{ path: '..', enabled: false }],
        vault: 'vaults/basic',
      },
    },
  ],
  services: ['obsidian'],
  reporters: ['obsidian'],
  cacheDir: CACHE_DIR,
  logLevel: 'warn',
  injectGlobals: false,
  waitforTimeout: 5000,
  // No retries (mocha or spec file): a flaky test must be fixed, not retried silently.
  mochaOpts: { ui: 'bdd', timeout: 60_000 },
}
