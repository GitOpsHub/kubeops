import { useCallback, useState } from 'react'
import {
  getApplicationOperations,
  getTargetEvents,
  getValuesRevisions,
  type ArgoAppStatus,
  type KubeEvent,
} from '../../api/argo'
import type { ApplicationOnboarding } from '../../api/onboarding'
import { LoadingState } from '../../components/ui/LoadingState'
import { Section } from '../../components/ui/Section'
import { StatusMark } from '../../components/ui/StatusMark'
import { usePolledResource } from '../../hooks/usePolledResource'
import { clockTime } from '../../lib/format'
import { isWarning } from '../argo/events'
import { buildTimeline, type TimelineEvent } from './timeline-events'
import './timeline.css'

/**
 * The application's history as one dated log: what KubeOps was asked to do,
 * what changed in Git, what Argo CD deployed, and what the cluster warned
 * about. Each source is optional — one that fails leaves a note rather than
 * an empty tab, and the record's own timestamps are always there.
 */

function dayLabel(value: string, now: Date) {
  const at = new Date(value)
  const days = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) /
      86_400_000,
  )
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function TimelineRow({ event }: { event: TimelineEvent }) {
  const [open, setOpen] = useState(false)
  // Only trouble is marked; a mark on every line would mark nothing.
  const marked = event.tone === 'err' || event.tone === 'warn'
  return (
    <li className="timeline-entry">
      {event.at ? (
        <time
          className="timeline-when num"
          dateTime={event.at}
          title={new Date(event.at).toLocaleString()}
        >
          {clockTime(event.at)}
        </time>
      ) : (
        <span className="timeline-when" />
      )}
      <span className="timeline-mark">
        {marked && (
          <StatusMark tone={event.tone} label={event.tone === 'err' ? 'Failed' : 'Warning'} />
        )}
      </span>
      <div className="timeline-copy">
        <span className="timeline-headline">
          <strong>{event.title}</strong>
          {event.meta && <span className="subtle">{event.meta}</span>}
          {event.href && (
            <a href={event.href} target="_blank" rel="noreferrer">
              {event.hrefLabel ?? 'Open'}
            </a>
          )}
          {event.parts && (
            <button
              type="button"
              className="link-button"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} clusters for ${event.title}`}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Hide clusters' : 'Show clusters'}
            </button>
          )}
        </span>
        {event.detail && <span className="timeline-detail">{event.detail}</span>}
        {event.parts && open && (
          <ul className="timeline-parts">
            {event.parts.map((part) => (
              <li key={part.id}>
                {part.perCluster?.clusterName}
                {part.meta && <span className="subtle">{part.meta}</span>}
                {part.href && (
                  <a href={part.href} target="_blank" rel="noreferrer">
                    {part.hrefLabel ?? 'Open'}
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

type Props = {
  record: ApplicationOnboarding
  statuses?: Record<string, ArgoAppStatus | undefined>
}

export function ApplicationTimeline({ record, statuses = {} }: Props) {
  const targetKey = record.targets.map((target) => target.id).join(',')
  const load = useCallback(
    async (signal: AbortSignal) => {
      const targetIds = targetKey ? targetKey.split(',') : []
      const [operations, revisions, ...events] = await Promise.allSettled([
        getApplicationOperations(record.id, 50, signal),
        getValuesRevisions(record.id, 20, signal),
        ...targetIds.map((id) => getTargetEvents(record.id, id, {}, signal)),
      ])
      const warnings: Record<string, KubeEvent[]> = {}
      targetIds.forEach((id, index) => {
        const result = events[index]
        if (result.status === 'fulfilled') {
          warnings[id] = (result.value as KubeEvent[]).filter(isWarning)
        }
      })
      return {
        operations: operations.status === 'fulfilled' ? operations.value : undefined,
        commits: revisions.status === 'fulfilled' ? revisions.value.items : undefined,
        warnings,
        missing: [
          operations.status === 'rejected' && 'the KubeOps audit trail',
          revisions.status === 'rejected' && 'Git history',
          events.some((result) => result.status === 'rejected') && 'cluster warnings',
        ].filter(Boolean) as string[],
      }
    },
    [record.id, targetKey],
  )
  const query = usePolledResource(load)
  const sources = query.data
  const events = buildTimeline(record, { ...sources, statuses })

  const now = new Date()
  // Consecutive events on the same calendar day share one heading.
  const days: { label: string; events: TimelineEvent[] }[] = []
  for (const event of events) {
    const label = event.at ? dayLabel(event.at, now) : 'Time not reported'
    const current = days[days.length - 1]
    if (current?.label === label) current.events.push(event)
    else days.push({ label, events: [event] })
  }

  return (
    <div className="timeline" aria-busy={query.loading}>
      {query.loading && (
        <LoadingState shape="none" label="Loading deploys, commits and warnings…" />
      )}
      {sources && sources.missing.length > 0 && (
        <p className="timeline-note" role="note">
          <StatusMark tone="warn" />
          Not shown: {sources.missing.join(', ')} could not be loaded.
        </p>
      )}
      {days.map((day) => (
        <Section flush title={day.label} key={day.label}>
          <ul className="timeline-list">
            {day.events.map((event) => (
              <TimelineRow key={event.id} event={event} />
            ))}
          </ul>
        </Section>
      ))}
    </div>
  )
}
