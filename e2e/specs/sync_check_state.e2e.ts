import { browser, expect } from '@wdio/globals'
import { obsidianPage } from 'wdio-obsidian-service'

const PLUGIN_ID = 'checklist-sync'
const COPY_A = 'Sync A.md'
const COPY_B = 'Sync B.md'
const MIRROR = 'Sync mirror.md'
// Line number of "Tent" in all three notes.
const TENT_LINE = 2
// Sync runs 1 s after an edit, and Obsidian saves an open note about 2 s after it.
const SYNC_TIMEOUT = 10_000

/** Replace the check state of a line in the active editor, as typing would. */
async function setState(path: string, line: number, state: string): Promise<void> {
  await obsidianPage.openFile(path)
  await browser.executeObsidian(
    ({ app, obsidian }, notePath, lineNumber, newState) => {
      const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)
      if (view?.file?.path !== notePath) {
        throw new Error(`${notePath} is not the active note`)
      }
      view.editor.replaceRange(newState, { line: lineNumber, ch: 3 }, { line: lineNumber, ch: 4 })
    },
    path,
    line,
    state,
  )
}

/** The file of a note, not the text in an open editor. */
async function fileText(path: string): Promise<string> {
  return browser.executeObsidian(({ app, obsidian }, notePath) => {
    const file = app.vault.getAbstractFileByPath(notePath)
    if (!(file instanceof obsidian.TFile)) {
      throw new Error(`${notePath} does not exist`)
    }
    return app.vault.read(file)
  }, path)
}

async function waitForTentState(path: string, state: string): Promise<void> {
  const expected = `- [${state}] Tent ^ci-tent01`
  let line: string | undefined
  await browser
    .waitUntil(
      async () => {
        line = (await fileText(path)).split('\n')[TENT_LINE]
        return line === expected
      },
      { timeout: SYNC_TIMEOUT },
    )
    .catch((error: unknown) => {
      console.error(`Expected "${expected}" in ${path}, found "${line}"`)
      throw error
    })
}

/** Switch the active note between Reading view and the editor. */
async function setMode(mode: 'preview' | 'source'): Promise<void> {
  await browser.executeObsidian(async ({ app, obsidian }, targetMode) => {
    const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)
    if (!view) {
      throw new Error('No active note')
    }
    // Merged into the current state, or the leaf loses the open file.
    const viewState = view.leaf.getViewState()
    await view.leaf.setViewState({ ...viewState, state: { ...viewState.state, mode: targetMode } })
  }, mode)
}

type PaneAction =
  | { readonly kind: 'read' | 'undo' | 'redo' }
  | { readonly kind: 'set-cursor'; readonly line: number; readonly ch: number }
  | { readonly kind: 'set-state'; readonly line: number; readonly state: string }
  | { readonly kind: 'append'; readonly line: number; readonly text: string }

/**
 * Do something in the open editor of a note, focused or not, and return what it shows. Without
 * `pane`, a 0-based number, the note must be open in exactly one pane, see `openSideBySide`.
 */
async function inPane(
  path: string,
  action: PaneAction,
  pane?: number,
): Promise<{ text: string; cursor: { line: number; ch: number } }> {
  return browser.executeObsidian(
    ({ app, obsidian }, notePath, todo, paneNumber) => {
      const views = app.workspace
        .getLeavesOfType('markdown')
        .flatMap(({ view }) => (view instanceof obsidian.MarkdownView ? [view] : []))
        .filter((view) => view.file?.path === notePath)
      const view = views[paneNumber ?? 0]
      if (!view || (paneNumber === undefined && views.length > 1)) {
        throw new Error(`Pane ${paneNumber ?? 'only'} of ${notePath} not found in ${views.length}`)
      }
      const { editor } = view
      if (todo.kind === 'undo') {
        editor.undo()
      } else if (todo.kind === 'redo') {
        editor.redo()
      } else if (todo.kind === 'set-cursor') {
        editor.setCursor({ line: todo.line, ch: todo.ch })
      } else if (todo.kind === 'set-state') {
        const { line, state } = todo
        editor.replaceRange(state, { line, ch: 3 }, { line, ch: 4 })
      } else if (todo.kind === 'append') {
        editor.replaceRange(todo.text, { line: todo.line, ch: editor.getLine(todo.line).length })
      }
      const { line, ch } = editor.getCursor()
      return { text: editor.getValue(), cursor: { line, ch } }
    },
    path,
    action,
    pane,
  )
}

async function waitForPaneText(path: string, text: string, pane?: number): Promise<void> {
  await browser.waitUntil(
    async () => (await inPane(path, { kind: 'read' }, pane)).text.includes(text),
    {
      timeout: SYNC_TIMEOUT,
      timeoutMsg: `"${text}" did not appear in the editor of ${path}`,
    },
  )
}

/** Open a note in a new pane next to the active one. */
async function openInSplit(notePath: string): Promise<void> {
  await browser.executeObsidian(async ({ app, obsidian }, path) => {
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof obsidian.TFile)) {
      throw new Error(`${path} does not exist`)
    }
    await app.workspace.getLeaf('split').openFile(file)
  }, notePath)
}

/** Close every note, then open two next to each other, each in a pane of its own. */
async function openSideBySide(left: string, right: string): Promise<void> {
  await browser.executeObsidian(async ({ app, obsidian }) => {
    // Closing does not wait for the save, so the note could be opened again with its old text.
    await Promise.all(
      app.workspace
        .getLeavesOfType('markdown')
        .map(async ({ view }) => (view instanceof obsidian.MarkdownView ? view.save() : undefined)),
    )
    app.workspace.detachLeavesOfType('markdown')
  })
  await obsidianPage.openFile(left)
  await openInSplit(right)
}

describe('sync check states', () => {
  before(async () => {
    await obsidianPage.enablePlugin(PLUGIN_ID)
  })

  it('writes a change in one copy to the other copy and the mirror', async () => {
    await setState(COPY_A, TENT_LINE, 'x')

    await waitForTentState(COPY_B, 'x')
    await waitForTentState(MIRROR, 'x')
    expect(await fileText(COPY_B)).toBe(
      '# Copy B\n\n- [x] Tent ^ci-tent01\n- [ ] Stove ^ci-stove1\n\n^ck-camping1\n',
    )
  })

  it('writes a change back the other way', async () => {
    await setState(COPY_B, TENT_LINE, '-')

    await waitForTentState(COPY_A, '-')
    await waitForTentState(MIRROR, '-')
  })

  it('writes a change in a mirror to both copies', async () => {
    await setState(MIRROR, TENT_LINE, '/')

    await waitForTentState(COPY_A, '/')
    await waitForTentState(COPY_B, '/')
  })

  it('syncs a checkbox clicked in Reading view', async () => {
    await obsidianPage.openFile(COPY_A)
    await setMode('preview')
    const checkbox = browser.$(
      '.workspace-leaf.mod-active .markdown-reading-view li:first-child > input[type="checkbox"]',
    )
    await checkbox.waitForClickable()
    // The state was "/", which a click turns into " ".
    await checkbox.click()

    await waitForTentState(COPY_A, ' ')
    await waitForTentState(COPY_B, ' ')
    await waitForTentState(MIRROR, ' ')
    await setMode('source')
  })
})

describe('sync check states of two open editors', () => {
  before(async () => {
    await obsidianPage.enablePlugin(PLUGIN_ID)
  })

  it('keeps the cursor and the undo history of another open editor', async () => {
    await openSideBySide(COPY_A, COPY_B)
    // Two changes by the user in B: one that sync never touches, and one that it writes over.
    await inPane(COPY_B, { kind: 'append', line: 0, text: ' edited' })
    await inPane(COPY_B, { kind: 'set-state', line: TENT_LINE, state: '-' })
    await waitForPaneText(COPY_A, '- [-] Tent')
    const cursor = { line: 3, ch: 8 }
    await inPane(COPY_B, { kind: 'set-cursor', ...cursor })
    await inPane(COPY_A, { kind: 'set-state', line: TENT_LINE, state: 'x' })
    await waitForPaneText(COPY_B, '- [x] Tent')
    const synced = await inPane(COPY_B, { kind: 'read' })
    expect(synced.cursor).toEqual(cursor)
    expect(synced.text).toContain('# Copy B edited')

    // The first undo reverts the check state in B, which must not bring back the old state.
    await inPane(COPY_B, { kind: 'undo' })
    expect((await inPane(COPY_B, { kind: 'read' })).text).toBe(synced.text)
    // The second one reverts the title, so the first one did use up the step of the check state.
    await inPane(COPY_B, { kind: 'undo' })
    const withoutTitle = synced.text.replace('# Copy B edited', '# Copy B')
    expect((await inPane(COPY_B, { kind: 'read' })).text).toBe(withoutTitle)

    await inPane(COPY_B, { kind: 'redo' })
    await inPane(COPY_B, { kind: 'redo' })
    expect((await inPane(COPY_B, { kind: 'read' })).text).toBe(synced.text)
  })

  it('syncs the undo of a change by the user', async () => {
    await openSideBySide(COPY_A, COPY_B)
    const { text } = await inPane(COPY_B, { kind: 'read' })
    await inPane(COPY_A, { kind: 'set-state', line: TENT_LINE, state: '?' })
    await waitForPaneText(COPY_B, '- [?] Tent')

    await inPane(COPY_A, { kind: 'undo' })

    await browser.waitUntil(async () => (await inPane(COPY_B, { kind: 'read' })).text === text, {
      timeout: SYNC_TIMEOUT,
      timeoutMsg: 'The undo in A did not reach B',
    })
  })

  for (const { pane, state } of [
    { pane: 0, state: '!' },
    { pane: 1, state: '>' },
  ]) {
    it(`keeps a synced state on undo in pane ${pane} of a note open in two`, async () => {
      await openSideBySide(COPY_A, COPY_A)
      await openInSplit(COPY_B)
      const { text } = await inPane(COPY_A, { kind: 'read' }, 0)
      await inPane(COPY_A, { kind: 'append', line: 0, text: ' edited' }, 0)
      await waitForPaneText(COPY_A, '# Copy A edited', 1)
      await inPane(COPY_B, { kind: 'set-state', line: TENT_LINE, state })
      await waitForPaneText(COPY_A, `- [${state}] Tent`, 0)
      await waitForPaneText(COPY_A, `- [${state}] Tent`, 1)

      await inPane(COPY_A, { kind: 'undo' }, pane)

      // The undo reverts the last edit by the user, not the sync, and Obsidian copies the result.
      const expected = text.replace(/\[.\] Tent/u, `[${state}] Tent`)
      expect((await inPane(COPY_A, { kind: 'read' }, pane)).text).toBe(expected)
      await browser.waitUntil(
        async () => (await inPane(COPY_A, { kind: 'read' }, 1 - pane)).text === expected,
        { timeoutMsg: 'The undo did not reach the other pane' },
      )
    })
  }
})
