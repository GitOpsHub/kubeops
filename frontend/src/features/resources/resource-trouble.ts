import type { ResourceNode } from '../../api/onboarding'
import { plural } from '../../lib/format'
import { normalise, statusMeta, statusWord } from '../../lib/status'

function infoValue(node: ResourceNode, names: string[]) {
  return node.info?.find((row) => names.includes(row.name.toLowerCase()))?.value ?? ''
}

export function isDrifted(node: ResourceNode) {
  return normalise(node.syncStatus) === 'outofsync'
}

/** Unhealthy, as opposed to merely on its way or not reported. */
export function isUnhealthy(node: ResourceNode) {
  const { tone } = statusMeta('health', node.healthStatus)
  return tone === 'err' || tone === 'warn'
}

/** Nothing to look at: healthy or without a health of its own, and not drifted. */
export function isSettled(node: ResourceNode) {
  const health = statusMeta('health', node.healthStatus)
  if (isDrifted(node) || health.inFlight) return false
  if (health.tone === 'ok') return true
  // A ReplicaSet with no pods often has no health at all; a pod always does.
  return normalise(node.healthStatus) === '' && normalise(node.kind) !== 'pod'
}

/**
 * Why a resource needs attention, e.g. "CrashLoopBackOff, 14 restarts". Only
 * what Argo CD's info rows say; without them, its health in a word. Empty for
 * a resource that needs none.
 */
export function troubleReason(node: ResourceNode) {
  const health = statusMeta('health', node.healthStatus)
  if (!isUnhealthy(node) && !health.inFlight) return ''
  const reason = infoValue(node, ['status reason', 'reason', 'message'])
  const restarts = Number(infoValue(node, ['restart count', 'restarts']))
  return [reason || health.label, restarts > 0 ? plural(restarts, 'restart') : '']
    .filter(Boolean)
    .join(', ')
}

/** Health and sync in words, for a name: "Degraded, out of sync". */
export function resourceState(node: ResourceNode) {
  return [
    node.healthStatus && node.healthStatus !== 'Unknown'
      ? statusWord('health', node.healthStatus)
      : '',
    isDrifted(node) ? 'out of sync' : '',
  ]
    .filter(Boolean)
    .join(', ')
}

function severity(node: ResourceNode) {
  if (isUnhealthy(node)) return 0
  if (isDrifted(node)) return 1
  return statusMeta('health', node.healthStatus).inFlight ? 2 : 3
}

/** Trouble first, then by kind and name. */
export function compareResourceTrouble(a: ResourceNode, b: ResourceNode) {
  return severity(a) - severity(b) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
}
