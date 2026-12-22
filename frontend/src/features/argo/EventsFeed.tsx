import { useCallback, useEffect, useMemo, useState } from 'react'
import { getTargetEvents, type EventFilter, type KubeEvent } from '../../api/argo'
import type { ApplicationDeployment } from '../../api/onboarding'
import { ChevronDownIcon } from '../../components/icons'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { Switch } from '../../components/ui/Field'
import { FilterMenu } from '../../components/ui/FilterMenu'
import { LoadingState } from '../../components/ui/LoadingState'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { SearchInput } from '../../components/ui/SearchInput'
import { StatusMark } from '../../components/ui/StatusMark'
import { Timestamp } from '../../components/ui/Timestamp'
import { Toolbar } from '../../components/ui/Toolbar'
import { usePolledResource } from '../../hooks/usePolledResource'
import { plural } from '../../lib/format'
import {
  eventKinds,
  filterEvents,
  groupEvents,
  isWarning,
  splitEvents,
  type EventGroup,
} from './events'
import './argo.css'

const pollIntervalMs = 15_000

type Props = {
  onboardingId: string
  target: ApplicationDeployment
  /** Narrows the feed to one object, e.g. from a resource's Info panel. */
  scope?: EventFilter
  onClearScope?: () => void
  /** Told how many warnings the application has, each time they are read. */
  onWarnings?: (count: number) => void
}

function EventRow({ event }: { event: KubeEvent }) {
  const warning = isWarning(event)
  // Both ends only when they differ: one event has one time.
  const spans = event.count > 1 && event.firstSeen && event.firstSeen !== event.lastSeen
  return (
    <li className="event-row" data-tone={warning ? 'warn' : 'idle'}>
      <StatusMark tone={warning ? 'warn' : 'idle'} label={warning ? 'Warning' : 'Normal'} />
      <strong className="event-reason">{event.reason}</strong>
      <p className="event-message">{event.message}</p>
      <span className="event-meta num">
        {event.count > 1 && <span>{plural(event.count, 'time')}</span>}
        <Timestamp value={event.lastSeen ?? event.firstSeen} fallback="Time not reported" />
        {spans && (
          <span className="subtle">
            first <Timestamp value={event.firstSeen} />
          </span>
        )}
      </span>
    </li>
  )
}

function EventObject({ group, startOpen }: { group: EventGroup; startOpen: boolean }) {
  const { warnings, normal } = splitEvents(group)
  // Follows `startOpen` until the reader chooses.
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? startOpen
  return (
    <section
      className="event-group"
      aria-label={`${group.object.kind} ${group.object.name}`.trim()}
    >
      <header className="event-group-head">
        <h2>
          <span className="event-group-kind">{group.object.kind}</span> {group.object.name}
        </h2>
        {group.warnings > 0 && (
          <span className="event-warnings num">{plural(group.warnings, 'warning')}</span>
        )}
        {normal.length > 0 && (
          <button
            type="button"
            className="event-toggle"
            aria-expanded={open}
            aria-label={`${plural(normal.length, 'normal event')} for ${group.object.name}`}
            onClick={() => setChoice(!open)}
          >
            {plural(normal.length, 'normal event')}
            <ChevronDownIcon aria-hidden="true" />
          </button>
        )}
      </header>
      <ol className="event-list">
        {[...warnings, ...(open ? normal : [])].map((event, index) => (
          <EventRow key={`${event.reason}-${event.lastSeen}-${index}`} event={event} />
        ))}
      </ol>
    </section>
  )
}

/**
 * Kubernetes events as Argo CD relays them. Without a scope that is the
 * Application's own events (sync started, resource updated, health changed);
 * with one, a single object's.
 */
export function EventsFeed({ onboardingId, target, scope, onClearScope, onWarnings }: Props) {
  const [warningsOnly, setWarningsOnly] = useState(false)
  const [kind, setKind] = useState('')
  const [search, setSearch] = useState('')

  const scopeKey = JSON.stringify(scope ?? {})
  const load = useCallback(
    (signal: AbortSignal) =>
      getTargetEvents(onboardingId, target.id, JSON.parse(scopeKey) as EventFilter, signal),
    [onboardingId, target.id, scopeKey],
  )
  const query = usePolledResource(load, { intervalMs: pollIntervalMs })
  const events = useMemo(() => query.data ?? [], [query.data])
  const kinds = useMemo(() => eventKinds(events), [events])
  const visible = useMemo(
    () => groupEvents(filterEvents(events, { warningsOnly, kind, search })),
    [events, warningsOnly, kind, search],
  )
  const warnings = events.filter(isWarning).length
  const filtered = warningsOnly || kind !== '' || search.trim() !== ''
  const scoped = Boolean(scope && (scope.uid || scope.name))
  // One object's events say nothing about the application's total.
  const total = query.data && !scoped ? warnings : undefined
  useEffect(() => {
    if (total !== undefined) onWarnings?.(total)
  }, [total, onWarnings])
  // A link may carry only the uid (the resource Info panel's does), so the
  // object is named from what came back when the link did not name it.
  const named = scope?.name ? scope : events[0]?.object
  const scopeLabel = [named?.kind, named?.name].filter(Boolean).join(' ') || 'one resource'
  // Ordinary events fold away only when there is trouble to read first, and
  // never when they are what was searched for.
  const startOpen = warnings === 0 || filtered || scoped

  const shown = visible.reduce((sum, group) => sum + group.events.length, 0)
  const summary = !query.data
    ? ''
    : filtered
      ? `${shown} of ${plural(events.length, 'event')}`
      : `${plural(events.length, 'event')}${warnings > 0 ? `, ${plural(warnings, 'warning')}` : ''}`

  function clearFilters() {
    setWarningsOnly(false)
    setKind('')
    setSearch('')
  }

  let body
  if (query.loading) {
    body = <LoadingState label="Loading events…" rows={4} />
  } else if (query.error && !query.data) {
    body = (
      <ErrorState
        titleAs="h2"
        title="Events could not be loaded"
        message={query.error.message}
        onRetry={() => void query.reload()}
      />
    )
  } else if (events.length === 0) {
    body = (
      <EmptyState
        compact
        titleAs="h2"
        title="No recent events"
        description="Kubernetes keeps events for about an hour, so a quiet application has none. Events appear here as Argo CD syncs and the cluster reacts."
      />
    )
  } else if (visible.length === 0) {
    body = (
      <EmptyState
        compact
        titleAs="h2"
        title="No events match these filters"
        description="Try a different kind or search, or show every event type."
        action={<Button onClick={clearFilters}>Clear filters</Button>}
      />
    )
  } else {
    body = visible.map((group) => (
      <EventObject key={group.key} group={group} startOpen={startOpen} />
    ))
  }

  return (
    <div className="events-feed">
      {scoped && (
        <div className="events-scope" role="note">
          <span>
            Showing events for <strong>{scopeLabel}</strong>
          </span>
          {onClearScope && (
            <Button size="sm" onClick={onClearScope}>
              Show application events
            </Button>
          )}
        </div>
      )}
      <Toolbar
        label="Filter events"
        search={
          <SearchInput
            label="Search events"
            placeholder="Reason, message or object"
            value={search}
            onChange={setSearch}
          />
        }
        filters={
          <>
            <FilterMenu
              label="Kind"
              allLabel="All"
              value={kind}
              onChange={setKind}
              options={kinds.map((item) => ({ value: item, label: item }))}
            />
            <Switch
              label="Warnings only"
              checked={warningsOnly}
              onChange={(event) => setWarningsOnly(event.target.checked)}
            />
          </>
        }
        summary={summary}
        end={
          <RefreshIndicator
            lastUpdated={query.lastUpdated}
            refreshing={query.refreshing}
            failed={Boolean(query.error)}
          />
        }
      />
      {query.error && query.data && (
        <Banner
          tone="error"
          title="Events could not be refreshed"
          onRetry={() => void query.reload()}
        >
          {query.error.message}
        </Banner>
      )}
      {body}
    </div>
  )
}
