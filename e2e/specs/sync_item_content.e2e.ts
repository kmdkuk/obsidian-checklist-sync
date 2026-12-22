import { browser, expect } from '@wdio/globals'
import { obsidianPage } from 'wdio-obsidian-service'

const PLUGIN_ID = 'checklist-sync'
const COPY_A = 'Content A.md'
const COPY_B = 'Content B.md'
const MIRROR = 'Content mirror.md'
// Sync runs 1 s after an edit, and Obsidian saves an open note about 2 s after it.
const SYNC_TIMEOUT = 10_000

const END = '\n^ck-kitchen1\n'
const PAN = '- [ ] Pan ^ci-pan001\n'
const KNIFE = '- [ ] Knife ^ci-knife1\n'
const SPOON = '- [ ] Spoon ^ci-spoon1\n'
const LIST = `${PAN}${KNIFE}${SPOON}${END}`

interface EditorContent {
  /** Everything below the title. */
  readonly list: string
  /** The list with `|` at the cursor. */
  readonly withCursor: string
}

/** Close every note and open one, or two next to each other. The first one is active. */
async function open(first: string, second?: string): Promise<void> {
  await browser.executeObsidian(async ({ app, obsidian }) => {
    // Closing does not wait for the save, so the note could be opened again with its old text.
    await Promise.all(
      app.workspace
        .getLeavesOfType('markdown')
        .map(async ({ view }) => (view instanceof obsidian.MarkdownView ? view.save() : undefined)),
    )
    app.workspace.detachLeavesOfType('markdown')
  })
  await obsidianPage.openFile(first)
  if (second === undefined) {
    return
  }
  await browser.executeObsidian(async ({ app, obsidian }, path) => {
    const active = app.workspace.getMostRecentLeaf()
    const file = app.vault.getAbstractFileByPath(path)
    if (!active || !(file instanceof obsidian.TFile)) {
      throw new Error(`Cannot open ${path} next to the active note`)
    }
    await app.workspace.getLeaf('split').openFile(file)
    app.workspace.setActiveLeaf(active, { focus: true })
  }, second)
}

type Action =
  | { readonly kind: 'read' | 'undo' | 'redo' }
  | { readonly kind: 'cursor-after' | 'select'; readonly text: string }
  | { readonly kind: 'replace'; readonly old: string; readonly text: string }

/** Do something in the open editor of a note, and return what it shows. */
async function inEditor(path: string, action: Action): Promise<EditorContent> {
  return browser.executeObsidian(
    ({ app, obsidian }, notePath, todo) => {
      const view = app.workspace
        .getLeavesOfType('markdown')
        .flatMap((leaf) => (leaf.view instanceof obsidian.MarkdownView ? [leaf.view] : []))
        .find(({ file }) => file?.path === notePath)
      if (!view) {
        throw new Error(`${notePath} is not open`)
      }
      const { editor } = view
      const positionOf = (text: string): number => {
        const start = editor.getValue().indexOf(text)
        if (start === -1) {
          throw new Error(`"${text}" is not in ${notePath}:\n${editor.getValue()}`)
        }
        return start
      }
      if (todo.kind === 'undo') {
        editor.undo()
      } else if (todo.kind === 'redo') {
        editor.redo()
      } else if (todo.kind === 'cursor-after') {
        editor.focus()
        editor.setCursor(editor.offsetToPos(positionOf(todo.text) + todo.text.length))
      } else if (todo.kind === 'select') {
        editor.focus()
        const start = positionOf(todo.text)
        const end = editor.offsetToPos(start + todo.text.length)
        editor.setSelection(editor.offsetToPos(start), end)
      } else if (todo.kind === 'replace') {
        const start = positionOf(todo.old)
        const end = editor.offsetToPos(start + todo.old.length)
        editor.replaceRange(todo.text, editor.offsetToPos(start), end)
      }
      const text = editor.getValue()
      const cursor = editor.posToOffset(editor.getCursor())
      const top = text.indexOf('\n\n') + 2
      return {
        list: text.slice(top),
        withCursor: `${text.slice(top, cursor)}|${text.slice(Math.max(top, cursor))}`,
      }
    },
    path,
    action,
  )
}

/** The file of a note below its title, not the text in an open editor. */
async function fileList(path: string): Promise<string> {
  return browser.executeObsidian(async ({ app, obsidian }, notePath) => {
    const file = app.vault.getAbstractFileByPath(notePath)
    if (!(file instanceof obsidian.TFile)) {
      throw new Error(`${notePath} does not exist`)
    }
    const text = await app.vault.read(file)
    return text.slice(text.indexOf('\n\n') + 2)
  }, path)
}

async function waitFor(
  what: string,
  read: () => Promise<string>,
  isExpected: (text: string) => boolean,
): Promise<string> {
  let text = ''
  await browser
    .waitUntil(
      async () => {
        text = await read()
        return isExpected(text)
      },
      { timeout: SYNC_TIMEOUT },
    )
    .catch((error: unknown) => {
      console.error(`Unexpected text in ${what}:\n${text}`)
      throw error
    })
  return text
}

async function waitForFile(path: string, list: string): Promise<void> {
  await waitFor(
    path,
    () => fileList(path),
    (text) => text === list,
  )
}

async function waitForEditor(path: string, list: string): Promise<void> {
  const read = async (): Promise<string> => (await inEditor(path, { kind: 'read' })).list
  await waitFor(`the editor of ${path}`, read, (text) => text === list)
}

/** Wait until the new item on the line has an ID in the editor, and return the ID. */
async function waitForId(path: string, line: string): Promise<string> {
  const idIn = (text: string): string | undefined =>
    text
      .split('\n')
      .find((each) => each.startsWith(`${line} ^ci-`))
      ?.slice(line.length + 1)
  const read = async (): Promise<string> => (await inEditor(path, { kind: 'read' })).list
  return (
    idIn(await waitFor(`the editor of ${path}`, read, (text) => idIn(text) !== undefined)) ?? ''
  )
}

async function type(text: string): Promise<void> {
  await browser.keys(Array.from(text))
}

/** Give both copies the first list again, through a normal edit. */
async function reset(): Promise<void> {
  const { list } = await inEditor(COPY_A, { kind: 'read' })
  if (list !== LIST) {
    await inEditor(COPY_A, { kind: 'replace', old: list, text: LIST })
  }
  await waitForFile(COPY_A, LIST)
  await waitForFile(COPY_B, LIST)
}

/** The first list in both copies, with the first one open. */
async function startOver(): Promise<void> {
  await obsidianPage.enablePlugin(PLUGIN_ID)
  await open(COPY_A)
  await reset()
}

describe('sync item content', () => {
  beforeEach(startOver)

  it('writes a new text to the other copy and the mirror', async () => {
    await inEditor(COPY_A, { kind: 'replace', old: 'Pan', text: 'Large pan' })

    await waitForFile(COPY_B, LIST.replace('Pan', 'Large pan'))
    await waitForFile(MIRROR, PAN.replace('Pan', 'Large pan'))
  })

  it('writes a new text in a mirror to the copies', async () => {
    await open(MIRROR)
    await inEditor(MIRROR, { kind: 'replace', old: '] Pan', text: '] Wok' })

    await waitForFile(COPY_A, LIST.replace('Pan', 'Wok'))
    await waitForFile(COPY_B, LIST.replace('Pan', 'Wok'))
    await open(COPY_A)
  })

  it('gives a new item an ID behind the cursor, and syncs what is typed next', async () => {
    await inEditor(COPY_A, { kind: 'cursor-after', text: 'ci-spoon1' })
    await browser.keys('Enter')
    await type('Bow')
    const id = await waitForId(COPY_A, '- [ ] Bow')
    expect((await inEditor(COPY_A, { kind: 'read' })).withCursor).toContain(`- [ ] Bow| ${id}\n`)

    await type('ls')

    const expected = LIST.replace(SPOON, `${SPOON}- [ ] Bowls ${id}\n`)
    await waitForFile(COPY_B, expected)
    expect((await inEditor(COPY_A, { kind: 'read' })).list).toBe(expected)
  })

  it('removes and reorders items', async () => {
    await inEditor(COPY_A, { kind: 'replace', old: PAN + KNIFE + SPOON, text: SPOON + PAN })

    await waitForFile(COPY_B, SPOON + PAN + END)
    // The mirror of an item stays, whatever happens to the list.
    expect(await fileList(MIRROR)).toBe(PAN)
  })

  it('removes nothing when a blank line splits the list, and says so', async () => {
    await inEditor(COPY_A, { kind: 'replace', old: KNIFE, text: `\n${KNIFE}` })

    const notice = browser.$('.notice*=splits the checklist')
    await notice.waitForExist({ timeout: SYNC_TIMEOUT })
    await waitForFile(COPY_A, LIST.replace(KNIFE, `\n${KNIFE}`))
    expect(await fileList(COPY_B)).toBe(LIST)
  })
})

describe('sync item content while the user types', () => {
  beforeEach(startOver)

  it('keeps the ID on its item when Enter is pressed before it', async () => {
    await inEditor(COPY_A, { kind: 'cursor-after', text: 'Knife' })
    await browser.keys('Enter')
    await type('Fork')
    const id = await waitForId(COPY_A, '- [ ] Fork')

    const expected = LIST.replace(KNIFE, `${KNIFE}- [ ] Fork ${id}\n`)
    expect((await inEditor(COPY_A, { kind: 'read' })).withCursor).toBe(
      expected.replace('Fork', 'Fork|'),
    )
    await waitForFile(COPY_B, expected)
  })

  it('keeps the ID on its item when Shift+Enter is pressed before it', async () => {
    await inEditor(COPY_A, { kind: 'cursor-after', text: 'Knife' })
    await browser.keys(['Shift', 'Enter'])
    await type('sharp')

    await waitFor(
      COPY_B,
      () => fileList(COPY_B),
      (text) => /^- \[ \] Knife \^ci-knife1\n[ \t]+sharp\n- \[ \] Spoon/m.test(text),
    )
    expect((await inEditor(COPY_A, { kind: 'read' })).withCursor).toMatch(
      /^- \[ \] Knife \^ci-knife1\n[ \t]+sharp\|\n- \[ \] Spoon/m,
    )
  })

  it('keeps the ID on its item when Shift+Enter replaces a selection before it', async () => {
    const before = LIST.replace('Knife', 'Knife big')
    await inEditor(COPY_A, { kind: 'replace', old: 'Knife', text: 'Knife big' })
    await waitForFile(COPY_B, before)
    await inEditor(COPY_A, { kind: 'select', text: ' big' })
    await browser.keys(['Shift', 'Enter'])
    await type('sharp')

    // Obsidian adds no indent here, so the text splits the list, and the other copy keeps all items.
    const after = LIST.replace(KNIFE, `${KNIFE}sharp\n`)
    expect((await inEditor(COPY_A, { kind: 'read' })).list).toBe(after)
    await waitForFile(COPY_A, after)
    expect(await fileList(COPY_B)).toBe(before)
  })
})

describe('Undo after a sync of item content', () => {
  beforeEach(startOver)

  it('does not bring back old text on undo after a write by sync', async () => {
    await open(COPY_A, COPY_B)
    await inEditor(COPY_A, { kind: 'replace', old: 'Knife', text: 'Bread knife' })
    await waitForEditor(COPY_B, LIST.replace('Knife', 'Bread knife'))
    await inEditor(COPY_B, { kind: 'replace', old: 'Bread knife', text: 'Cleaver' })
    const synced = LIST.replace('Knife', 'Cleaver')
    await waitForEditor(COPY_A, synced)

    await inEditor(COPY_A, { kind: 'undo' })
    expect((await inEditor(COPY_A, { kind: 'read' })).list).toBe(synced)
    await inEditor(COPY_A, { kind: 'redo' })
    expect((await inEditor(COPY_A, { kind: 'read' })).list).toBe(synced)
  })

  it('leaves no ID behind when a new item is undone', async () => {
    await inEditor(COPY_A, { kind: 'cursor-after', text: 'Pan' })
    await browser.keys('Enter')
    await type('Lid')
    const id = await waitForId(COPY_A, '- [ ] Lid')
    await waitForFile(COPY_B, LIST.replace(PAN, `${PAN}- [ ] Lid ${id}\n`))

    await inEditor(COPY_A, { kind: 'undo' })

    expect((await inEditor(COPY_A, { kind: 'read' })).list).toBe(LIST)
    await waitForFile(COPY_B, LIST)
  })
})
