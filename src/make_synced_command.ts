import { type Editor, Notice, type Plugin } from 'obsidian'
import type { ChecklistIndex } from './checklist_index.js'
import { type MakeSyncedRefusal, makeChecklistSynced } from './make_synced.js'

export const MAKE_SYNCED_COMMAND_ID = 'make-checklist-synced'

/** Add the command that turns the checklist under the cursor into a synced checklist. */
export function registerMakeSyncedCommand(plugin: Plugin, index: ChecklistIndex): void {
  plugin.addCommand({
    id: MAKE_SYNCED_COMMAND_ID,
    name: 'Make checklist under cursor synced',
    editorCallback: (editor) => makeSynced(editor, index),
  })
}

function makeSynced(editor: Editor, index: ChecklistIndex): void {
  const result = makeChecklistSynced(editor.getValue(), editor.getCursor().line, index.usedIds())
  if (result.kind === 'edits') {
    editor.transaction({ changes: [...result.edits] })
  } else {
    new Notice(refusalMessage(result))
  }
}

function refusalMessage(refusal: MakeSyncedRefusal): string {
  if (refusal.kind === 'not-in-checklist') {
    return 'The cursor is not in a checklist.'
  }
  if (refusal.kind === 'already-synced') {
    return 'This checklist is already synced.'
  }
  return `Line ${refusal.line + 1} already has a block ID. Remove it or move it, then try again.`
}
