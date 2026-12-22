import { useCallback, useEffect, useMemo } from 'react'
import { Link, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import { isMultiPodKind, type LogResourceRef } from '../../api/argo'
import { ApiError } from '../../api/client'
import { getApplicationOnboarding, getTargetResources } from '../../api/onboarding'
import { buttonClass } from '../../components/ui/button-class'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { usePolledResource } from '../../hooks/usePolledResource'
import type { AppShellContext } from '../../lib/app-shell'
import { loggableResources, resourceKey } from './loggable'
import { LogPicker, ResourcePicker } from './LogPicker'
import { LogViewer } from './LogViewer'
import './log-viewer.css'

/**
 * The log viewer with the whole window to itself. Everything that picks what
 * is streamed lives in the URL, so a link pasted into an incident channel
 * opens the same target, resource, and container.
 */
export function LogsPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const { setApplicationTopbar } = useOutletContext<AppShellContext>()

  const loadRecord = useCallback(
    (signal: AbortSignal) => getApplicationOnboarding(id, signal),
    [id],
  )
  const recordQuery = usePolledResource(loadRecord)
  const record = recordQuery.data
  const missing = recordQuery.error instanceof ApiError && recordQuery.error.status === 404

  const targets = useMemo(() => record?.targets ?? [], [record])
  const requestedTarget = params.get('target') ?? ''
  const target = targets.find((item) => item.id === requestedTarget) ?? targets[0]
  const targetId = target?.id ?? ''

  const loadResources = useCallback(
    (signal: AbortSignal) => getTargetResources(id, targetId, signal),
    [id, targetId],
  )
  const resourcesQuery = usePolledResource(loadResources, { enabled: Boolean(targetId) })
  const candidates = useMemo(
    () => loggableResources(resourcesQuery.data ?? []),
    [resourcesQuery.data],
  )

  // A deep-linked resource is honoured even when it is not (or no longer) in
  // the tree, e.g. a pod that has since been replaced still has previous logs.
  const kind = params.get('kind') ?? ''
  const name = params.get('name') ?? ''
  const namespace = params.get('namespace') ?? ''
  const fallback = candidates.find((node) => isMultiPodKind(node.kind)) ?? candidates[0]
  const resource: LogResourceRef | null =
    kind && name
      ? { kind, name, namespace }
      : fallback
        ? { kind: fallback.kind, name: fallback.name, namespace: fallback.namespace }
        : null

  const recordName = record?.name
  useEffect(() => {
    setApplicationTopbar(recordName ? { name: recordName } : null)
  }, [recordName, setApplicationTopbar])
  useEffect(() => () => setApplicationTopbar(null), [setApplicationTopbar])

  function pick(next: { target: string; resource?: LogResourceRef }) {
    const search = new URLSearchParams({ target: next.target })
    if (next.resource) {
      search.set('kind', next.resource.kind)
      search.set('name', next.resource.name)
      if (next.resource.namespace) search.set('namespace', next.resource.namespace)
    }
    setParams(search, { replace: true })
  }

  const applicationHref = `/applications/${encodeURIComponent(id)}`
  const title = <h1 className="logs-title">Logs</h1>

  if (!record) {
    return (
      <div className="page page--sheet page--fill">
        <div className="log-context">{title}</div>
        {missing ? (
          <EmptyState
            title="Application not found"
            description="It may have been offboarded, or the link is wrong."
            action={
              <Link className={buttonClass('secondary', 'sm')} to="/applications">
                View applications
              </Link>
            }
          />
        ) : recordQuery.error ? (
          <ErrorState
            titleAs="h2"
            title="The application could not be loaded"
            message={recordQuery.error.message}
            onRetry={() => void recordQuery.reload()}
          />
        ) : (
          <LoadingState label="Loading application…" shape="none" />
        )}
      </div>
    )
  }

  // Read together these are where the logs come from: application, cluster,
  // resource, and then the container, which the viewer adds.
  const path = (
    <>
      <span className="logs-page-start">
        {title}
        <Link to={applicationHref}>{record.name}</Link>
      </span>
      {targets.length > 1 ? (
        <LogPicker label="Target" value={targetId} onChange={(target) => pick({ target })}>
          {targets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.clusterName}
            </option>
          ))}
        </LogPicker>
      ) : (
        target && <span>{target.clusterName}</span>
      )}
    </>
  )

  let body
  if (!target) {
    body = (
      <EmptyState
        title="No deployment targets"
        description="This application is not deployed to any cluster, so there are no logs to read."
        action={
          <Link className={buttonClass('secondary', 'sm')} to={applicationHref}>
            Back to {record.name}
          </Link>
        }
      />
    )
  } else if (resource) {
    body = (
      <LogViewer
        key={`${targetId}/${resourceKey(resource)}`}
        onboardingId={id}
        targetId={targetId}
        resource={resource}
        initialContainer={params.get('container') ?? ''}
        onContainerChange={(container) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current)
              next.set('container', container)
              return next
            },
            { replace: true },
          )
        }
        pickers={
          <>
            {path}
            <ResourcePicker
              resource={resource}
              candidates={candidates}
              onPick={(next) => pick({ target: targetId, resource: next })}
            />
          </>
        }
      />
    )
  } else if (resourcesQuery.loading) {
    body = <LoadingState label="Loading resources…" shape="none" />
  } else if (resourcesQuery.error) {
    body = (
      <ErrorState
        title="Resources could not be loaded"
        message={resourcesQuery.error.message}
        onRetry={() => void resourcesQuery.reload()}
      />
    )
  } else {
    body = (
      <EmptyState
        title="Nothing to read logs from"
        description={`Argo CD reports no pods or workloads on ${target.clusterName} yet. Sync the application, then come back.`}
        action={
          <Link className={buttonClass('secondary', 'sm')} to={applicationHref}>
            Back to {record.name}
          </Link>
        }
      />
    )
  }

  return (
    <section className="page page--sheet page--fill" aria-label="Log viewer">
      {/* The viewer draws the path itself, so it is there for every state. */}
      {!(target && resource) && <div className="log-context">{path}</div>}
      {body}
    </section>
  )
}
