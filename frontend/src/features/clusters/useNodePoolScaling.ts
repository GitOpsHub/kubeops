import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../../api/client'
import { scaleNodePool, type ClusterDetails, type NodePool } from '../../api/inventory'
import { useToast } from '../../components/ui/toast-context'
import { isPoolSettled, parseDesiredCount } from './node-pools'

export type PendingScale = { pool: NodePool; desiredCount: number }

const pollEveryMs = 5_000
const pollForMs = 120_000

/**
 * Scaling one node pool: review the number, confirm it, then watch the
 * provider until the pool has settled at it.
 */
export function useNodePoolScaling(
  clusterId: string,
  load: (signal?: AbortSignal, quiet?: boolean) => Promise<ClusterDetails | null>,
) {
  const toast = useToast()
  // The one pool whose number field is open.
  const [editing, setEditing] = useState<{ poolId: string; value: string } | null>(null)
  // Validation stays beside the field; what the provider did is a toast.
  const [invalid, setInvalid] = useState('')
  const [pending, setPending] = useState<PendingScale | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [scaling, setScaling] = useState<PendingScale | null>(null)
  const startedAt = useRef(0)

  useEffect(() => {
    if (!scaling) return
    const poll = async () => {
      if (Date.now() - startedAt.current >= pollForMs) {
        toast.info('Scaling is still continuing in the cloud provider.')
        setScaling(null)
        return
      }
      const next = await load(undefined, true)
      const pool = next?.nodePools.find((item) => item.id === scaling.pool.id)
      if (pool && pool.desiredCount === scaling.desiredCount && isPoolSettled(pool.status)) {
        toast.success(`${pool.name} is now configured for ${pool.desiredCount} nodes.`)
        setScaling(null)
      }
    }
    const interval = window.setInterval(() => void poll(), pollEveryMs)
    return () => window.clearInterval(interval)
  }, [load, scaling, toast])

  function toggle(pool: NodePool) {
    setInvalid('')
    setEditing((current) =>
      current?.poolId === pool.id ? null : { poolId: pool.id, value: String(pool.desiredCount) },
    )
  }

  function change(value: string) {
    setInvalid('')
    setEditing((current) => current && { ...current, value })
  }

  function review(pool: NodePool) {
    const { count, error } = parseDesiredCount(pool, editing?.value ?? '')
    setInvalid(error)
    if (count !== null) setPending({ pool, desiredCount: count })
  }

  async function confirm() {
    if (!pending) return
    const { pool, desiredCount } = pending
    setSubmitting(true)
    try {
      const result = await scaleNodePool(clusterId, pool.id, desiredCount)
      if (result.status === 'unchanged') {
        toast.info(`${pool.name} is already configured for ${desiredCount} nodes.`)
      } else {
        toast.info(`Scaling ${pool.name} to ${desiredCount} nodes…`)
        startedAt.current = Date.now()
        setScaling(pending)
      }
      setPending(null)
      setEditing(null)
      await load(undefined, true)
    } catch (error) {
      toast.error('The scaling request failed', {
        description: errorMessage(error, 'The provider rejected the request.'),
      })
    } finally {
      setSubmitting(false)
    }
  }

  return {
    editing,
    invalid,
    pending,
    submitting,
    scalingPoolId: scaling?.pool.id ?? '',
    toggle,
    change,
    review,
    cancel: () => setPending(null),
    confirm,
  }
}

export type NodePoolScaling = ReturnType<typeof useNodePoolScaling>
