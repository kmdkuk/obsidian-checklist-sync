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

/** Do something in the open editor of a note, focused or not, and return what it shows. */
async function inPane(
  path: string,
  action: PaneAction,
): Promise<{ text: string; cursor: { line: number; ch: number } }> {
  return browser.executeObsidian(
    ({ app, obsidian }, notePath, todo) => {
      const editor = app.workspace
        .getLeavesOfType('markdown')
        .map(({ view }) => (view instanceof obsidian.MarkdownView ? view : undefined))
        .find((view) => view?.file?.path === notePath)?.editor
      if (!editor) {
        throw new Error(`${notePath} is not open`)
      }
      if (todo.kind === 'undo') {
        editor.undo()
      } else if (todo.kind === 'redo') {
        editor.redo()
      } else if (todo.kind === 'set-cursor') {
        editor.setCursor({ line: todo.line, ch: todo.ch })
      } else if (todo.kind === 'set-state') {
        const { line, state } = todo
        editor.replaceRange(state, { line, ch: 3 }, { line, ch: 4 })
      }
      const { line, ch } = editor.getCursor()
      return { text: editor.getValue(), cursor: { line, ch } }
    },
    path,
    action,
  )
}

async function waitForPaneText(path: string, text: string): Promise<void> {
  await browser.waitUntil(async () => (await inPane(path, { kind: 'read' })).text.includes(text), {
    timeout: SYNC_TIMEOUT,
    timeoutMsg: `"${text}" did not appear in the editor of ${path}`,
  })
}

/** Open a note in the current pane and another one in a new pane next to it. */
async function openSideBySide(left: string, right: string): Promise<void> {
  await obsidianPage.openFile(left)
  await browser.executeObsidian(async ({ app, obsidian }, path) => {
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof obsidian.TFile)) {
      throw new Error(`${path} does not exist`)
    }
    await app.workspace.getLeaf('split').openFile(file)
  }, right)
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

  it('keeps the cursor and the undo history of another open editor', async () => {
    await openSideBySide(COPY_A, COPY_B)
    const cursor = { line: 3, ch: 8 }
    await inPane(COPY_B, { kind: 'set-cursor', ...cursor })
    await inPane(COPY_A, { kind: 'set-state', line: TENT_LINE, state: 'x' })

    await waitForPaneText(COPY_B, '- [x] Tent')
    expect((await inPane(COPY_B, { kind: 'read' })).cursor).toEqual(cursor)

    // B still has a change by the user in its history, from a test above.
    const inSync = (await inPane(COPY_B, { kind: 'read' })).text
    await inPane(COPY_B, { kind: 'undo' })
    expect((await inPane(COPY_B, { kind: 'read' })).text).toBe(inSync)
    await inPane(COPY_B, { kind: 'redo' })
    expect((await inPane(COPY_B, { kind: 'read' })).text).toBe(inSync)
  })

  it('syncs the undo of a change by the user', async () => {
    await inPane(COPY_A, { kind: 'undo' })

    await waitForPaneText(COPY_A, '- [ ] Tent')
    await waitForPaneText(COPY_B, '- [ ] Tent')
  })
})
