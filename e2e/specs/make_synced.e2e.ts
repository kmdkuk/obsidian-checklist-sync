import { browser, expect } from '@wdio/globals'
import { obsidianPage } from 'wdio-obsidian-service'

const PLUGIN_ID = 'checklist-sync'
const COMMAND_ID = `${PLUGIN_ID}:make-checklist-synced`
// Line number in vaults/basic/Make synced.md.
const FIRST_TASK_LINE = 2

// `app.commands` is not part of Obsidian's public API, so its types do not declare it.
declare module 'obsidian' {
  interface App {
    readonly commands: {
      readonly commands: Record<string, unknown>
      executeCommandById(id: string): boolean
    }
  }
}

describe('make checklist synced', () => {
  before(async () => {
    await obsidianPage.enablePlugin(PLUGIN_ID)
  })

  it('lists the command', async () => {
    const listed = await browser.executeObsidian(
      ({ app }, id) => app.commands.commands[id] !== undefined,
      COMMAND_ID,
    )

    expect(listed).toBe(true)
  })

  it('adds the IDs to the checklist under the cursor', async () => {
    await obsidianPage.openFile('Make synced.md')

    const result = await browser.executeObsidian(
      ({ app }, id, line) => {
        const editor = app.workspace.activeEditor?.editor
        if (!editor) {
          throw new Error('Make synced.md did not open in an editor')
        }
        editor.setCursor({ line, ch: 0 })
        const executed = app.commands.executeCommandById(id)
        return { executed, markdown: editor.getValue() }
      },
      COMMAND_ID,
      FIRST_TASK_LINE,
    )

    // The whole note, so that any other change fails. The fixture ends with a newline.
    const expected = new RegExp(
      `^${[
        '# Packing',
        '',
        '- \\[ \\] Passport \\^ci-[a-z0-9]{6}',
        '- \\[x\\] Charger \\^ci-[a-z0-9]{6}',
        '  - \\[ \\] Cable \\^ci-[a-z0-9]{6}',
        '',
        '\\^ck-[a-z0-9]{8}',
        '',
        'Notes after the list\\.',
      ].join('\n')}\n?$`,
    )
    expect(result).toEqual({ executed: true, markdown: expect.stringMatching(expected) })
  })
})
