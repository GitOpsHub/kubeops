import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { EventFilter } from '../../api/argo'
import type { ApplicationDeployment } from '../../api/onboarding'
import { worstTarget } from '../../lib/status'
import { isDetailTab, type DetailTab } from './detail-links'

// Query keys that narrow the Events tab to one object.
const eventScopeKeys = ['uid', 'kind', 'name', 'namespace'] as const
const clearEventScope = Object.fromEntries(eventScopeKeys.map((key) => [key, null]))

/**
 * The tab, cluster, and event scope the page is on, all kept in the URL so a
 * link lands on the same view.
 */
export function useDetailUrl(recordId: string | undefined, targets: ApplicationDeployment[]) {
  const [params, setParams] = useSearchParams()

  const update = useCallback(
    (patch: Record<string, string | null>) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value)
            else next.delete(key)
          }
          return next
        },
        { replace: true },
      )
    },
    [setParams],
  )

  // Without a choice the page opens on the worst cluster, then stays on it: a
  // poll that changes which one is worst must not swap what is being read.
  const [opened, setOpened] = useState<{ recordId?: string; targetId?: string }>({})
  const kept = opened.recordId === recordId ? opened.targetId : undefined
  const initial = targets.find((target) => target.id === kept) ?? worstTarget(targets)
  if (recordId && initial && (opened.recordId !== recordId || opened.targetId !== initial.id)) {
    setOpened({ recordId, targetId: initial.id })
  }

  const tabParam = params.get('tab')
  const tab: DetailTab = isDetailTab(tabParam) ? tabParam : 'resources'
  const eventScope: EventFilter = {}
  for (const key of eventScopeKeys) {
    const value = params.get(key)
    if (value) eventScope[key] = value
  }

  return {
    tab,
    target: targets.find((item) => item.id === params.get('target')) ?? initial,
    eventScope,
    clearScope: () => update(clearEventScope),
    selectTab: (next: string) =>
      update({ tab: next === 'resources' ? null : next, ...clearEventScope }),
    selectTarget: (targetId: string) => update({ target: targetId, ...clearEventScope }),
    openSync: (targetId: string) => update({ tab: 'sync', target: targetId, ...clearEventScope }),
  }
}
