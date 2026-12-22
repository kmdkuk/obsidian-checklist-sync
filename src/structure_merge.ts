import type { BaseItem } from './sync_base.js'

/** The structure of one copy of a checklist, and what it is compared with. */
export interface CopyStructure {
  /** The structure this copy was last in step with. */
  readonly own: readonly BaseItem[]
  /** The structure it has now. */
  readonly structure: readonly BaseItem[]
  /** Items whose check state or text changed in this copy. */
  readonly editedIds: ReadonlySet<string>
}

/** An item in the tree that the depths of a structure describe. */
interface TreeNode {
  readonly id: string
  parent: TreeNode | undefined
  /** Depth below the parent, more than 1 if a line without a checkbox is between them. */
  offset: number
  readonly children: TreeNode[]
}

/**
 * Merge the structures of the copies of one checklist (ADR 0002, "Conflicts"). What each copy
 * changed is applied to `current`, one copy after the other, so the last one wins: pass them from
 * the oldest to the newest.
 *
 * An item removed in one copy and edited in another stays. An item whose parent is removed takes
 * the parent's place. The result is never empty unless `current` is. Its depths fit the tree, but
 * not always the lines around the items: normalize it with `structureOf`.
 */
export function mergeStructures(
  current: readonly BaseItem[],
  copies: readonly CopyStructure[],
): readonly BaseItem[] {
  const result = new StructureTree(current)
  for (const copy of copies) {
    const editedElsewhere = new Set(
      copies.filter((other) => other !== copy).flatMap(({ editedIds }) => Array.from(editedIds)),
    )
    applyCopy(result, copy, editedElsewhere)
  }
  const merged = result.toStructure()
  return merged.length === 0 ? current : merged
}

/** The structure without these items. Their children take their place. */
export function withoutItems(
  structure: readonly BaseItem[],
  ids: ReadonlySet<string>,
): readonly BaseItem[] {
  if (!structure.some(({ id }) => ids.has(id))) {
    return structure
  }
  const tree = new StructureTree(structure)
  for (const id of ids) {
    tree.remove(id)
  }
  return tree.toStructure()
}

/** Do to `result` what the user did to one copy. */
function applyCopy(
  result: StructureTree,
  { own, structure, editedIds }: CopyStructure,
  editedElsewhere: ReadonlySet<string>,
): void {
  const before = new StructureTree(own)
  const after = new StructureTree(structure)
  for (const { id } of own) {
    if (!after.get(id) && !editedElsewhere.has(id)) {
      result.remove(id)
    }
  }
  // Another copy removed an item that is known here but not in the result. Only an edit brings it
  // back, not a move.
  const isWanted = ({ id }: TreeNode): boolean =>
    !before.get(id) || result.get(id) !== undefined || editedIds.has(id)
  const wanted = after.nodes().filter(isWanted)
  const unmoved = unmovedIds(before, after, new Set(wanted.map(({ id }) => id)))
  // In document order, so that the parent and the sibling above are in place already.
  for (const node of wanted) {
    if (!unmoved.has(node.id) || !result.get(node.id)) {
      placeLike(result, after, node)
    }
  }
}

/** Those of the items that have the same parent and the same order among their siblings. */
function unmovedIds(
  before: StructureTree,
  after: StructureTree,
  ids: ReadonlySet<string>,
): ReadonlySet<string> {
  const positions = new Map(before.nodes().map(({ id }, i) => [id, i]))
  const unmoved = new Set<string>()
  for (const parent of [after.root, ...after.nodes()]) {
    const staying = parent.children.filter(({ id, offset }) => {
      const old = before.get(id)
      return ids.has(id) && old?.parent?.id === parent.id && old.offset === offset
    })
    for (const { id } of longestIncreasing(staying, (node) => positions.get(node.id) ?? 0)) {
      unmoved.add(id)
    }
  }
  return unmoved
}

/** Put an item where it is in `after`, or as close to it as the items of `result` allow. */
function placeLike(result: StructureTree, after: StructureTree, node: TreeNode): void {
  // If the parent is gone, the item takes its place below the nearest ancestor that is left.
  let top = node
  while (top.parent?.parent && !result.get(top.parent.id)) {
    top = top.parent
  }
  const parent = (top.parent && result.get(top.parent.id)) ?? result.root
  const candidates = nodesBefore(top === node ? (node.parent?.children ?? []) : after.nodes(), node)
  result.place(node.id, {
    parent,
    offset: top.offset,
    afterOneOf: candidates.map(({ id }) => id).reverse(),
  })
}

function nodesBefore(nodes: readonly TreeNode[], node: TreeNode): readonly TreeNode[] {
  return nodes.slice(0, nodes.indexOf(node))
}

/** Where to put an item. */
interface Target {
  readonly parent: TreeNode
  readonly offset: number
  /** The item goes below the first of these that is a child of `parent`, else to the top. */
  readonly afterOneOf: readonly string[]
}

/** A structure as a tree that can be changed. */
class StructureTree {
  readonly root: TreeNode = { id: '', parent: undefined, offset: 0, children: [] }
  private readonly byId = new Map<string, TreeNode>()

  constructor(structure: readonly BaseItem[]) {
    let last = { node: this.root, depth: -1 }
    const open = [last]
    for (const { id, depth } of structure) {
      while (last.depth >= depth) {
        open.pop()
        last = open[open.length - 1] ?? { node: this.root, depth: -1 }
      }
      if (!this.byId.has(id)) {
        const parent = last.node
        // The offset of a top item is its depth.
        const offset = depth - Math.max(last.depth, 0)
        const node: TreeNode = { id, parent, offset, children: [] }
        parent.children.push(node)
        this.byId.set(id, node)
        last = { node, depth }
        open.push(last)
      }
    }
  }

  get(id: string): TreeNode | undefined {
    return this.byId.get(id)
  }

  /** Every item in document order. */
  nodes(): readonly TreeNode[] {
    const below = (node: TreeNode): TreeNode[] =>
      node.children.flatMap((child) => [child, ...below(child)])
    return below(this.root)
  }

  toStructure(): readonly BaseItem[] {
    const below = (node: TreeNode, depth: number): BaseItem[] =>
      node.children.flatMap((child) => [
        { id: child.id, depth: depth + child.offset },
        ...below(child, depth + child.offset),
      ])
    return below(this.root, 0)
  }

  /** Remove an item. Its children take its place. */
  remove(id: string): void {
    const node = this.byId.get(id)
    const siblings = node?.parent?.children
    if (!node || !siblings) {
      return
    }
    for (const child of node.children) {
      child.parent = node.parent
      child.offset = node.offset
    }
    siblings.splice(siblings.indexOf(node), 1, ...node.children)
    this.byId.delete(id)
  }

  /** Add an item, or move it together with its children. */
  place(id: string, { parent, offset, afterOneOf }: Target): void {
    const node = this.byId.get(id) ?? { id, parent: undefined, offset, children: [] }
    this.byId.set(id, node)
    if (isInside(parent, node)) {
      // Another copy nested the new parent under this item. Swap them.
      const siblings = node.parent?.children ?? []
      detach(parent)
      siblings.splice(siblings.indexOf(node), 0, parent)
      parent.parent = node.parent
      parent.offset = node.offset
    }
    detach(node)
    const above = afterOneOf
      .map((other) => this.byId.get(other))
      .find((other) => other?.parent === parent)
    parent.children.splice(above ? parent.children.indexOf(above) + 1 : 0, 0, node)
    node.parent = parent
    node.offset = offset
  }
}

function detach(node: TreeNode): void {
  const siblings = node.parent?.children
  if (siblings) {
    siblings.splice(siblings.indexOf(node), 1)
  }
}

function isInside(node: TreeNode, outer: TreeNode): boolean {
  let ancestor: TreeNode | undefined = node
  while (ancestor && ancestor !== outer) {
    ancestor = ancestor.parent
  }
  return ancestor === outer
}

/**
 * The longest part of the list, in its order, with increasing values. Of several, the one found
 * first from the top, so that every device picks the same.
 */
function longestIncreasing<T>(list: readonly T[], valueOf: (element: T) => number): readonly T[] {
  const chains: T[][] = []
  for (const element of list) {
    const value = valueOf(element)
    const longest = chains.reduce<readonly T[]>((best, chain) => {
      const last = chain[chain.length - 1]
      return last !== undefined && valueOf(last) < value && chain.length > best.length
        ? chain
        : best
    }, [])
    chains.push([...longest, element])
  }
  return chains.reduce<readonly T[]>(
    (best, chain) => (chain.length > best.length ? chain : best),
    [],
  )
}
