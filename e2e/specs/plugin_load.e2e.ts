import { browser, expect } from '@wdio/globals'
import { obsidianPage } from 'wdio-obsidian-service'

const PLUGIN_ID = 'checklist-sync'

interface ErrorCollector {
  readonly errors: string[]
  readonly originalConsoleError: Console['error']
  readonly listeners: AbortController
}

interface CollectingWindow extends Window {
  checklistSyncE2e?: ErrorCollector
}

// `app.plugins` is not part of Obsidian's public API, so its types do not declare it.
declare module 'obsidian' {
  interface App {
    readonly plugins: {
      readonly plugins: Record<string, unknown>
      readonly enabledPlugins: ReadonlySet<string>
    }
  }
}

// The functions passed to executeObsidian are stringified and run inside Obsidian, so they
// cannot use anything from this module except types.
function installErrorCollector(): void {
  const collectingWindow = window as CollectingWindow
  const errors: string[] = []
  const originalConsoleError = console.error
  const listeners = new AbortController()
  const describeError = (value: unknown): string =>
    value instanceof Error ? (value.stack ?? value.message) : String(value)

  console.error = (...args: unknown[]): void => {
    errors.push(args.map(describeError).join(' '))
    originalConsoleError(...args)
  }
  window.addEventListener(
    'error',
    (event) => errors.push(describeError((event.error as unknown) ?? event.message)),
    {
      signal: listeners.signal,
    },
  )
  window.addEventListener(
    'unhandledrejection',
    (event) => errors.push(describeError(event.reason)),
    { signal: listeners.signal },
  )
  collectingWindow.checklistSyncE2e = { errors, originalConsoleError, listeners }
}

function removeErrorCollector(): void {
  const collectingWindow = window as CollectingWindow
  const collector = collectingWindow.checklistSyncE2e
  if (collector === undefined) {
    return
  }
  console.error = collector.originalConsoleError
  collector.listeners.abort()
  delete collectingWindow.checklistSyncE2e
}

describe('plugin load', () => {
  after(async () => {
    await browser.executeObsidian(removeErrorCollector)
  })

  it('enables the plugin without console errors', async () => {
    await browser.executeObsidian(installErrorCollector)

    await obsidianPage.enablePlugin(PLUGIN_ID)

    const state = await browser.executeObsidian(({ app }, pluginId) => {
      const { plugins } = app
      return {
        loaded: plugins.plugins[pluginId] !== undefined,
        enabled: plugins.enabledPlugins.has(pluginId),
        errors: (window as CollectingWindow).checklistSyncE2e?.errors,
      }
    }, PLUGIN_ID)

    // One assertion, so that a failure also prints the collected errors.
    expect(state).toEqual({ loaded: true, enabled: true, errors: [] })
  })
})
