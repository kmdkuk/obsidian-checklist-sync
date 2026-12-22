// Test helpers for the checklist writer tests, shared by several test files.
import type {
  BodyLine,
  ChecklistContent,
  ChecklistItemContent,
  ItemContent,
  ParseOptions,
} from './checklist_parser.js'
import { applyDecision } from './checklist_writer.js'
import { checklistOf } from './content_equality.js'

/** An item whose text is its name. */
export function item(
  name: string,
  { depth = 0, state = ' ', lines = [] }: Partial<ChecklistItemContent> = {},
): ChecklistItemContent {
  return { id: `ci-${name}`, text: name, depth, state, lines }
}

/** A line with a bullet. */
export function bullet(text: string, depth = 1): BodyLine {
  return { kind: 'bullet', depth, text }
}

/** A line without a bullet. */
export function continuation(text: string, depth = 1): BodyLine {
  return { kind: 'text', depth, text }
}

/** Write a checklist and its items to a note. */
export function applyChecklist(
  markdown: string,
  checklistId: string,
  content: ChecklistContent,
  options?: ParseOptions,
): string {
  const items = content.items.flatMap(
    ({ id, state, text, lines }): Array<[string, ItemContent]> =>
      id === undefined ? [] : [[id, { state, text, lines }]],
  )
  const checklists = new Map([[checklistId, checklistOf(content)]])
  return applyDecision(markdown, { items: new Map(items), checklists }, options)
}

/** Write one item to a note. */
export function applyMirror(
  markdown: string,
  itemId: string,
  content: ItemContent,
  options?: ParseOptions,
): string {
  const items = new Map([[itemId, content]])
  return applyDecision(markdown, { items, checklists: new Map() }, options)
}

/** Says that another checklist owns `ci-m`. */
export function itemOwner(id: string): string | undefined {
  return id === 'ci-m' ? 'ck-two' : undefined
}

/** A checklist without a preamble. */
export function checklist(...items: ChecklistItemContent[]): ChecklistContent {
  return { preamble: [], items }
}

/** Apply content to a note that is only one checklist, and return the list lines. */
export function rewrite(list: string, content: ChecklistContent): string {
  const result = applyChecklist(`${list}\n\n^ck-one`, 'ck-one', content)
  if (!result.endsWith('\n\n^ck-one')) {
    throw new Error('The checklist ID is gone')
  }
  return result.slice(0, -'\n\n^ck-one'.length)
}
