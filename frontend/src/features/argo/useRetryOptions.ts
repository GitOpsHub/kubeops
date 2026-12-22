import { useCallback, useEffect, useState } from 'react'
import type { ArgoAppStatus, ArgoOperation, SyncOptions } from '../../api/argo'

/** A requested sync that has not shown up by then is not waited for. */
export const requestMemoryMs = 2 * 60_000

type Requested = {
  options: SyncOptions
  /** The operation on show when this was sent, so that one is never matched. */
  before: string | null
  at: number
}

type Memory = {
  requested?: Requested
  /** The operation a request turned into, by its start time. */
  started?: { startedAt: string; options: SyncOptions }
}

type Statuses = Record<string, ArgoAppStatus | undefined>

/** Whether an operation new to this page is the one that was asked for. */
function answers(requested: Requested, operation: ArgoOperation) {
  return (
    Date.now() - requested.at < requestMemoryMs &&
    !operation.initiatedBy.automated &&
    !operation.dryRun &&
    operation.prune === requested.options.prune
  )
}

/**
 * The options a retry repeats. Argo CD reports only whether an operation
 * pruned, so the rest are remembered here — for the one operation they started
 * and no other. A failure of an automated sync, of someone else's, or of one
 * from before this page was opened retries as a plain sync: guessing Force
 * would delete and recreate resources nobody asked to replace.
 */
export function useRetryOptions(statuses: Statuses) {
  const [memory, setMemory] = useState<Record<string, Memory>>({})

  // The first new operation decides, whether or not it is the one: anything
  // after it was certainly not started by the request.
  useEffect(() => {
    setMemory((current) => {
      let next = current
      for (const [id, { requested, started }] of Object.entries(current)) {
        const operation = statuses[id]?.operation
        if (!requested || !operation?.startedAt || operation.startedAt === requested.before) {
          continue
        }
        next = {
          ...next,
          [id]: answers(requested, operation)
            ? { started: { startedAt: operation.startedAt, options: requested.options } }
            : { started },
        }
      }
      return next
    })
  }, [statuses])

  /** Call before sending a sync. A dry run applied nothing, so it is ignored. */
  const expect = useCallback(
    (targetIds: string[], options: SyncOptions) => {
      if (options.dryRun) return
      setMemory((current) => {
        const next = { ...current }
        for (const id of targetIds) {
          const status = statuses[id]
          // Without a status there is no telling old operations from new.
          const requested = status && {
            options,
            before: status.operation?.startedAt ?? null,
            at: Date.now(),
          }
          next[id] = { ...current[id], requested }
        }
        return next
      })
    },
    [statuses],
  )

  /** Call when a sync could not be started. */
  const forget = useCallback((targetIds: string[]) => {
    setMemory((current) => {
      const next = { ...current }
      for (const id of targetIds) next[id] = { started: current[id]?.started }
      return next
    })
  }, [])

  /** What retrying the operation a target is showing would send. */
  function optionsFor(targetId: string): SyncOptions {
    const operation = statuses[targetId]?.operation
    const started = memory[targetId]?.started
    const known =
      started && started.startedAt === operation?.startedAt && !operation.dryRun
        ? started.options
        : { prune: operation?.prune ?? true, force: false, applyOutOfSyncOnly: false }
    return { ...known, dryRun: false, targetIds: [targetId] }
  }

  return { expect, forget, optionsFor }
}
