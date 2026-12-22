import { useCallback, useState } from 'react'
import {
  getResourceManifestComparison,
  getTargetResources,
  type ResourceNode,
} from '../../api/onboarding'
import { usePolledResource } from '../../hooks/usePolledResource'
import { normalise } from '../../lib/status'
import { toRef } from '../resources/resource-ref'

export function isDrifted(node: ResourceNode) {
  return normalise(node.syncStatus) === 'outofsync'
}

// Pods and ReplicaSets are made by controllers and churn, so there is never
// anything in Git to compare them with.
const madeByControllers = new Set(['pod', 'replicaset'])

/** The resources worth comparing, drifted first, then by kind and name. */
export function comparableResources(nodes: ResourceNode[]) {
  return nodes
    .filter((node) => !madeByControllers.has(normalise(node.kind)))
    .sort(
      (left, right) =>
        Number(isDrifted(right)) - Number(isDrifted(left)) ||
        left.kind.localeCompare(right.kind) ||
        left.name.localeCompare(right.name),
    )
}

/**
 * One cluster's resources, and the desired and live manifest of the selected
 * one. Each answer carries what it is about, so an old one is never shown
 * under a new selection.
 */
export function useManifests(onboardingId: string, targetId: string) {
  const loadNodes = useCallback(
    async (signal: AbortSignal) => ({
      targetId,
      nodes: comparableResources(await getTargetResources(onboardingId, targetId, signal)),
    }),
    [onboardingId, targetId],
  )
  const resources = usePolledResource(loadNodes, { enabled: Boolean(targetId) })
  const current = resources.data?.targetId === targetId ? resources.data : undefined
  const nodes = current?.nodes ?? []

  const [picked, setPicked] = useState('')
  const selected = nodes.find((node) => node.uid === picked) ?? nodes.at(0)

  // Nothing here polls, so the node keeps its identity until a reload.
  const loadManifests = useCallback(
    async (signal: AbortSignal) => {
      const answer = await getResourceManifestComparison(
        onboardingId,
        targetId,
        toRef(selected!),
        signal,
      )
      return {
        key: `${targetId}/${selected!.uid}`,
        desired: answer.desiredManifest,
        live: answer.manifest,
      }
    },
    [onboardingId, targetId, selected],
  )
  const comparison = usePolledResource(loadManifests, { enabled: Boolean(selected) })
  const manifests =
    selected && comparison.data?.key === `${targetId}/${selected.uid}` ? comparison.data : undefined

  const failure = resources.error ?? (manifests ? null : comparison.error)
  // A failure from the last selection is not this one's while it is loading.
  const [failed, setFailed] = useState<{ error: Error; about: string } | null>(null)
  const about = `${targetId}/${selected?.uid ?? ''}`
  if (failure && failed?.error !== failure) setFailed({ error: failure, about })
  const error = failure && failed?.error === failure && failed.about === about ? failure : null

  return {
    nodes,
    selected,
    select: setPicked,
    manifests,
    error: error?.message ?? '',
    loading: !error && (!current || (Boolean(selected) && !manifests)),
    reload: () => void (current ? comparison.reload() : resources.reload()),
  }
}
