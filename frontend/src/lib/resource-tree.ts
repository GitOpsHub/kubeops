import type { ResourceNode, ResourceRef } from '../api/onboarding'

/**
 * Argo CD returns the resource tree as a flat list where each node points at
 * its owner, so the hierarchy (Deployment → ReplicaSet → Pod) has to be rebuilt
 * before it can be rendered.
 */

export type ResourceTreeNode = ResourceNode & {
  depth: number
  children: ResourceTreeNode[]
}

export function resourceKey(ref: ResourceRef) {
  return `${ref.group}/${ref.kind}/${ref.namespace}/${ref.name}`
}

function compare(a: ResourceNode, b: ResourceNode) {
  return a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
}

/**
 * Rebuilds the forest, with every node's children sorted and its depth set. A
 * node whose parent is missing from the response is treated as a root so
 * nothing is silently dropped.
 */
export function buildResourceForest(nodes: ResourceNode[]): ResourceTreeNode[] {
  const byUid = new Map<string, ResourceTreeNode>()
  for (const node of nodes) {
    byUid.set(node.uid, { ...node, depth: 0, children: [] })
  }

  const roots: ResourceTreeNode[] = []
  for (const node of byUid.values()) {
    const parent = node.parentUid ? byUid.get(node.parentUid) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }

  const setDepth = (node: ResourceTreeNode, depth: number) => {
    node.depth = depth
    node.children.sort(compare)
    for (const child of node.children) setDepth(child, depth + 1)
  }
  roots.sort(compare)
  for (const root of roots) setDepth(root, 0)
  return roots
}
