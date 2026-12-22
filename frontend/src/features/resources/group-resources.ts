import type { ResourceNode } from '../../api/onboarding'
import { plural } from '../../lib/format'
import { layoutResourceGraph, resourceCategory } from '../../lib/resource-graph'
import { compareResourceTrouble, isSettled } from './resource-trouble'

/**
 * Folds what a reader never needs one by one before the tree is laid out: a
 * workload's healthy pods, and the ReplicaSets left over from old rollouts.
 * Anything unhealthy, drifted, or still moving always keeps a card of its own.
 */

export type ResourceGroup = {
  uid: string
  members: ResourceNode[]
}

const groupPrefix = 'group:'

export function isGroupUid(uid: string) {
  return uid.startsWith(groupPrefix)
}

function kindOf(node: ResourceNode) {
  return node.kind.toLowerCase()
}

/**
 * `nodes` is what the filters left; `all` is everything reported, which is
 * what says whether a ReplicaSet really has no pods. Groups named in
 * `expanded` stay as separate cards.
 */
export function groupResources(
  nodes: ResourceNode[],
  all: ResourceNode[],
  expanded: ReadonlySet<string> = new Set(),
): { nodes: ResourceNode[]; groups: Map<string, ResourceGroup> } {
  const owners = new Set(all.map((node) => node.parentUid).filter(Boolean))
  // Owners whose current ReplicaSet is known, so the empty ones beside it are
  // the older ones rather than a workload scaled to nothing.
  const rolledOut = new Set(
    all
      .filter((node) => kindOf(node) === 'replicaset' && owners.has(node.uid))
      .map((node) => node.parentUid),
  )

  const groups = new Map<string, ResourceGroup>()
  const groupOf = new Map<string, string>()
  for (const node of nodes) {
    if (!node.parentUid || !isSettled(node)) continue
    const kind = kindOf(node)
    const foldable =
      kind === 'pod' ||
      (kind === 'replicaset' && !owners.has(node.uid) && rolledOut.has(node.parentUid))
    if (!foldable) continue
    const uid = `${groupPrefix}${kind}:${node.parentUid}`
    const group = groups.get(uid) ?? { uid, members: [] }
    group.members.push(node)
    groups.set(uid, group)
    groupOf.set(node.uid, uid)
  }
  for (const [uid, group] of groups) {
    // One pod is clearer as itself than as "1 pod healthy".
    const single = kindOf(group.members[0]) === 'pod' && group.members.length < 2
    if (single || expanded.has(uid)) groups.delete(uid)
  }

  const placed = new Set<string>()
  const result: ResourceNode[] = []
  for (const node of nodes) {
    const group = groups.get(groupOf.get(node.uid) ?? '')
    if (!group) {
      result.push(node)
    } else if (!placed.has(group.uid)) {
      placed.add(group.uid)
      result.push(groupNode(group))
    }
  }
  return { nodes: result, groups }
}

/** The card a group is drawn as: its first member, renamed. */
function groupNode({ uid, members }: ResourceGroup): ResourceNode {
  const [first] = members
  const count = members.length
  return {
    ...first,
    uid,
    name: kindOf(first) === 'pod' ? `${count} pods healthy` : plural(count, 'older ReplicaSet'),
    info: [],
    images: [],
  }
}

/**
 * Splits off the configuration nothing in the tree points at. Drawn, those are
 * loose cards with no edges; as a list they say the same in one line each.
 */
export function splitConnected(nodes: ResourceNode[]) {
  const joined = new Set(layoutResourceGraph(nodes).edges.flatMap((edge) => [edge.from, edge.to]))
  const loose = (node: ResourceNode) =>
    !joined.has(node.uid) && ['support', 'identity'].includes(resourceCategory(node.kind))
  return {
    drawn: nodes.filter((node) => !loose(node)),
    listed: nodes.filter(loose).sort(compareResourceTrouble),
  }
}

/** Every unhealthy card and all that leads to one, for drawing the way there. */
export function troublePath(
  unhealthy: Iterable<string>,
  edges: { from: string; to: string }[],
): ReadonlySet<string> {
  const path = new Set(unhealthy)
  // Edges run owner to owned, so each pass climbs one level.
  for (let grew = true; grew;) {
    grew = false
    for (const edge of edges) {
      if (path.has(edge.to) && !path.has(edge.from)) {
        path.add(edge.from)
        grew = true
      }
    }
  }
  return path
}
