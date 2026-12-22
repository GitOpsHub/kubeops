import { useCallback, useEffect, useState } from 'react'
import { errorMessage, isAbortError } from '../../api/client'
import {
  getClusterArgoAccess,
  getClusterDetails,
  type ArgoAccess,
  type Cluster,
  type ClusterDetails,
} from '../../api/inventory'
import { getOnboardingClusters } from '../../api/onboarding'

/**
 * Live details for one cluster, and its Argo CD link. `known` is the row it
 * was opened from; a link can also name a cluster that is not on the page.
 */
export function useClusterDetails(clusterId: string, known: Cluster | undefined) {
  const [details, setDetails] = useState<ClusterDetails | null>(null)
  const [listed, setListed] = useState<Cluster | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [argoAccess, setArgoAccess] = useState<ArgoAccess | null>(null)
  const [argoError, setArgoError] = useState('')
  const isKnown = known !== undefined

  const load = useCallback(
    async (signal?: AbortSignal, quiet = false) => {
      if (!quiet) setLoading(true)
      try {
        const next = await getClusterDetails(clusterId, signal)
        setDetails(next)
        setError('')
        return next
      } catch (failure) {
        if (!isAbortError(failure)) {
          setError(errorMessage(failure, 'Live details could not be loaded'))
        }
        return null
      } finally {
        if (!quiet && !signal?.aborted) setLoading(false)
      }
    },
    [clusterId],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    void getClusterArgoAccess(clusterId, controller.signal)
      .then((access) => {
        setArgoAccess(access)
        setArgoError('')
      })
      .catch((failure) => {
        if (!isAbortError(failure)) {
          setArgoError(errorMessage(failure, 'No Argo CD access was found for this cluster'))
        }
      })
    return () => controller.abort()
  }, [clusterId, load])

  // Details come from the provider, so they fail exactly when its source does.
  // The inventory still knows the cluster, and a link to it should say what.
  useEffect(() => {
    if (!error || isKnown) return
    const controller = new AbortController()
    void getOnboardingClusters(controller.signal)
      .then((clusters) => setListed(clusters.find((item) => item.id === clusterId) ?? null))
      .catch(() => {})
    return () => controller.abort()
  }, [clusterId, error, isKnown])

  return {
    cluster: known ?? details?.cluster ?? listed,
    details,
    loading,
    error,
    load,
    argoAccess,
    argoError,
  }
}
