import { type Editor, Notice, type Plugin } from 'obsidian'
import { unsyncChecklist } from './unsync.js'

export const UNSYNC_COMMAND_ID = 'unsync-checklist'

/** Add the command that turns the synced checklist under the cursor into a normal one. */
export function registerUnsyncCommand(plugin: Plugin): void {
  plugin.addCommand({
    id: UNSYNC_COMMAND_ID,
    name: 'Unsync checklist under cursor',
    editorCallback: unsync,
  })
}

function unsync(editor: Editor): void {
  const result = unsyncChecklist(editor.getValue(), editor.getCursor().line)
  if (result.kind === 'edits') {
    // One transaction, so that one undo brings everything back.
    editor.transaction({ changes: [...result.edits] })
  } else {
    new Notice('The cursor is not in a synced checklist.')
  }
}
