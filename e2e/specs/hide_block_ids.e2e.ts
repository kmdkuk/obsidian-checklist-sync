import { browser, expect } from '@wdio/globals'
import { obsidianPage } from 'wdio-obsidian-service'

const PLUGIN_ID = 'checklist-sync'
const PASSPORT_ID = '^ci-p3x7ka'
const CHARGER_ID = '^ci-x9a0de'
const CHECKLIST_ID = '^ck-k7f2m9qa'
// Line numbers in vaults/basic/Synced.md.
const TITLE_LINE = 0
const CHARGER_LINE = 3
const CHECKLIST_ID_LINE = 5

type Mode = 'live-preview' | 'source' | 'reading'

async function show(mode: Mode, cursorLine: number): Promise<void> {
  await browser.executeObsidian(
    async ({ app, obsidian }, targetMode, line) => {
      await app.workspace.openLinkText('Synced', '')
      const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)
      if (!view) {
        throw new Error('Synced.md did not open in a Markdown view')
      }
      // Merged into the current state, or the leaf loses the open file.
      const viewState = view.leaf.getViewState()
      await view.leaf.setViewState({
        ...viewState,
        state: {
          ...viewState.state,
          mode: targetMode === 'reading' ? 'preview' : 'source',
          source: targetMode === 'source',
        },
      })
      view.editor.setCursor({ line, ch: 0 })
    },
    mode,
    cursorLine,
  )
}

/** Texts of the elements in the active tab. A hidden mode of the view stays in the DOM. */
async function textsOf(selector: string): Promise<string[]> {
  return browser.execute(
    (query) => [...document.querySelectorAll(query)].map((element) => element.textContent),
    `.workspace-leaf.mod-active ${selector}`,
  )
}

/** Wait until the rendered texts pass `isReady`, then return them for the assertions. */
async function waitForTexts(
  selector: string,
  isReady: (text: string) => boolean,
): Promise<string[]> {
  let texts: string[] = []
  await browser
    .waitUntil(async () => {
      texts = await textsOf(selector)
      return isReady(texts.join('\n'))
    })
    .catch((error: unknown) => {
      console.error(`Rendered texts of ${selector}:`, texts)
      throw error
    })
  return texts
}

const EDITOR_LINES = '.markdown-source-view .cm-content .cm-line'

describe('hide block IDs', () => {
  before(async () => {
    await obsidianPage.enablePlugin(PLUGIN_ID)
  })

  it('hides sync IDs in Live Preview and keeps other block IDs', async () => {
    await show('live-preview', TITLE_LINE)

    const lines = await waitForTexts(
      EDITOR_LINES,
      (text) => text.includes('Passport') && !text.includes('^ci-') && !text.includes('^ck-'),
    )

    expect(lines.join('\n')).toContain('^myblock')
  })

  it('shows the ID of the item line with the cursor', async () => {
    await show('live-preview', CHARGER_LINE)

    const lines = await waitForTexts(EDITOR_LINES, (text) => text.includes(CHARGER_ID))

    expect(lines.find((line) => line.includes('Charger'))).toContain(CHARGER_ID)
    expect(lines.join('\n')).not.toContain(PASSPORT_ID)
    expect(lines.join('\n')).not.toContain(CHECKLIST_ID)
  })

  it('shows the checklist ID line with the cursor', async () => {
    await show('live-preview', CHECKLIST_ID_LINE)

    const lines = await waitForTexts(EDITOR_LINES, (text) => text.includes(CHECKLIST_ID))

    expect(lines).toContain(CHECKLIST_ID)
    expect(lines.join('\n')).not.toContain('^ci-')
  })

  it('shows every ID in Source mode', async () => {
    await show('source', TITLE_LINE)

    // Wait for every ID: the previous test leaves CHECKLIST_ID visible in Live Preview.
    const lines = await waitForTexts(EDITOR_LINES, (text) =>
      [PASSPORT_ID, CHARGER_ID, CHECKLIST_ID].every((id) => text.includes(id)),
    )

    expect(lines.join('\n')).toContain(PASSPORT_ID)
    expect(lines.join('\n')).toContain(CHARGER_ID)
    expect(lines.join('\n')).toContain(CHECKLIST_ID)
  })

  it('shows no sync IDs in Reading view', async () => {
    await show('reading', TITLE_LINE)

    const [preview] = await waitForTexts(
      '.markdown-reading-view .markdown-preview-view',
      (text) => text.includes('Passport') && text.includes('Charger'),
    )

    expect(preview).not.toContain('^ci-')
    expect(preview).not.toContain('^ck-')
  })
})
