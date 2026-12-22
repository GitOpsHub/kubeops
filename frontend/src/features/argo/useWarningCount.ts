import { useCallback } from 'react'
import { getTargetEvents } from '../../api/argo'
import { usePolledResource } from '../../hooks/usePolledResource'
import { isWarning } from './events'

const pollIntervalMs = 60_000

/**
 * How many warnings the Events tab holds, so the tab can say so from any
 * other. Undefined until known: an unread count is not 0. Pass `enabled` false
 * while the Events tab is polling the same events, and have it `report` its
 * count, so the tab and the feed under it always agree.
 */
export function useWarningCount(onboardingId: string, targetId: string, enabled: boolean) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const events = await getTargetEvents(onboardingId, targetId, {}, signal)
      return { targetId, count: events.filter(isWarning).length }
    },
    [onboardingId, targetId],
  )
  const { data, mutate } = usePolledResource(load, {
    intervalMs: pollIntervalMs,
    enabled: enabled && Boolean(onboardingId && targetId),
  })
  const report = useCallback(
    (count: number) => mutate(() => ({ targetId, count })),
    [mutate, targetId],
  )
  return { count: data?.targetId === targetId ? data.count : undefined, report }
}
