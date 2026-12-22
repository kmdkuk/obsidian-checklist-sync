import { browser, expect } from '@wdio/globals'
import { obsidianPage } from 'wdio-obsidian-service'

const PLUGIN_ID = 'checklist-sync'
const COMMAND_ID = `${PLUGIN_ID}:unsync-checklist`
const UNSYNCED = 'Unsync A.md'
const COPY_B = 'Unsync B.md'
const COPY_C = 'Unsync C.md'
// Line numbers in the Unsync notes.
const TENT_LINE = 2
const STOVE_LINE = 3
// Line number of the task in Welcome.md.
const WELCOME_TASK_LINE = 4
// Sync runs 1 s after an edit, and Obsidian saves an open note about 2 s after it.
const SYNC_TIMEOUT = 10_000

// `app.commands` is not part of Obsidian's public API, so its types do not declare it.
declare module 'obsidian' {
  interface App {
    readonly commands: {
      readonly commands: Record<string, unknown>
      executeCommandById(id: string): boolean
    }
  }
}

async function closeNotes(): Promise<void> {
  await browser.executeObsidian(({ app }) => {
    app.workspace.detachLeavesOfType('markdown')
  })
}

/** Run the command with the cursor on a line of the active note, and return what then shows. */
async function unsyncAt(line: number): Promise<{ text: string; notices: string[] }> {
  return browser.executeObsidian(
    ({ app }, id, cursorLine) => {
      const editor = app.workspace.activeEditor?.editor
      if (!editor) {
        throw new Error('No note is open in an editor')
      }
      editor.setCursor({ line: cursorLine, ch: 0 })
      if (!app.commands.executeCommandById(id)) {
        throw new Error(`${id} did not run`)
      }
      const notices = Array.from(document.querySelectorAll('.notice'), (el) => el.textContent)
      return { text: editor.getValue(), notices }
    },
    COMMAND_ID,
    line,
  )
}

/** Replace the check state of a line in the active editor, as typing would. */
async function setState(line: number, state: string): Promise<void> {
  await browser.executeObsidian(
    ({ app }, lineNumber, newState) => {
      const editor = app.workspace.activeEditor?.editor
      if (!editor) {
        throw new Error('No note is open in an editor')
      }
      editor.replaceRange(newState, { line: lineNumber, ch: 3 }, { line: lineNumber, ch: 4 })
    },
    line,
    state,
  )
}

/** The text in the active editor, which can be newer than its file. */
async function editorText(): Promise<string> {
  return browser.executeObsidian(({ app }) => {
    const editor = app.workspace.activeEditor?.editor
    if (!editor) {
      throw new Error('No note is open in an editor')
    }
    return editor.getValue()
  })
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

async function waitForFileText(path: string, expected: string): Promise<void> {
  await browser.waitUntil(async () => (await fileText(path)).includes(expected), {
    timeout: SYNC_TIMEOUT,
    timeoutMsg: `"${expected}" did not appear in ${path}`,
  })
}

describe('unsync checklist', () => {
  before(async () => {
    await obsidianPage.enablePlugin(PLUGIN_ID)
    await closeNotes()
  })

  it('lists the command', async () => {
    const listed = await browser.executeObsidian(
      ({ app }, id) => app.commands.commands[id] !== undefined,
      COMMAND_ID,
    )

    expect(listed).toBe(true)
  })

  it('turns one copy into a normal checklist that no longer syncs', async () => {
    await obsidianPage.openFile(UNSYNCED)
    const { text } = await unsyncAt(TENT_LINE)
    expect(text).toBe('# Unsync A\n\n- [ ] Tent\n- [ ] Stove\n')

    await setState(TENT_LINE, 'x')
    await closeNotes()
    // The save restarts the sync delay of A. Once it is done, A syncs before B, so a change that
    // wrongly leaves A would be in the other copies by the time C gets the change of B.
    await waitForFileText(UNSYNCED, '- [x] Tent')
    await obsidianPage.openFile(COPY_B)
    await setState(STOVE_LINE, '/')
    await waitForFileText(COPY_C, '- [/] Stove')

    expect(await editorText()).toContain('- [ ] Tent ^ci-unsyt1')
    expect(await fileText(COPY_C)).toContain('- [ ] Tent ^ci-unsyt1')
    expect(await fileText(UNSYNCED)).toBe('# Unsync A\n\n- [x] Tent\n- [ ] Stove\n')
    await closeNotes()
  })

  it('shows a notice and changes nothing in a normal checklist', async () => {
    await obsidianPage.openFile('Welcome.md')
    const original = await fileText('Welcome.md')

    const { text, notices } = await unsyncAt(WELCOME_TASK_LINE)

    expect(text).toBe(original)
    expect(notices).toContainEqual(
      expect.stringContaining('The cursor is not in a synced checklist.'),
    )
  })
})
