import { isLoggableKind, type LogResourceRef } from '../../api/argo'
import type { ResourceNode } from '../../api/onboarding'

// Workloads first: "all pods of the Deployment" is usually what is wanted.
const kindOrder = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'ReplicaSet', 'Pod']

export function resourceKey(ref: LogResourceRef) {
  return `${ref.kind}/${ref.namespace ?? ''}/${ref.name}`
}

/** What can be read logs from, in the order the picker lists it. */
export function loggableResources(nodes: ResourceNode[]) {
  return nodes
    .filter((node) => isLoggableKind(node.kind))
    .sort(
      (left, right) =>
        kindOrder.indexOf(left.kind) - kindOrder.indexOf(right.kind) ||
        left.name.localeCompare(right.name),
    )
}

/** Resources by kind, for an option group each. */
export function groupByKind(resources: ResourceNode[]) {
  return kindOrder
    .map((kind) => ({ kind, items: resources.filter((node) => node.kind === kind) }))
    .filter((group) => group.items.length > 0)
}
