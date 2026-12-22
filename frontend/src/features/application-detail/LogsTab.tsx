import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { LogResourceRef } from '../../api/argo'
import { getTargetResources, type ApplicationDeployment } from '../../api/onboarding'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { usePolledResource } from '../../hooks/usePolledResource'
import { loggableResources, resourceKey } from '../log-viewer/loggable'
import { ResourcePicker } from '../log-viewer/LogPicker'
import { LogViewer } from '../log-viewer/LogViewer'
import { logsPageHref } from '../log-viewer/logs-link'
import '../log-viewer/log-viewer.css'

type Props = {
  onboardingId: string
  /** The Deployment named after the application is the default choice. */
  applicationName: string
  target: ApplicationDeployment
}

/** Live logs for the selected cluster, beside everything else on the page. */
export function LogsTab({ onboardingId, applicationName, target }: Props) {
  const load = useCallback(
    (signal: AbortSignal) => getTargetResources(onboardingId, target.id, signal),
    [onboardingId, target.id],
  )
  const query = usePolledResource(load)
  const candidates = useMemo(() => loggableResources(query.data ?? []), [query.data])
  const [picked, setPicked] = useState('')
  const fallback =
    candidates.find((node) => node.kind === 'Deployment' && node.name === applicationName) ??
    candidates[0]
  const node = candidates.find((item) => resourceKey(item) === picked) ?? fallback
  const resource: LogResourceRef | null = node
    ? { kind: node.kind, name: node.name, namespace: node.namespace }
    : null

  if (query.loading) return <LoadingState label="Loading resources…" shape="none" />
  if (query.error && !query.data) {
    return (
      <ErrorState
        titleAs="h2"
        title="Resources could not be loaded"
        message={query.error.message}
        onRetry={() => void query.reload()}
      />
    )
  }
  if (!resource) {
    return (
      <EmptyState
        title="Nothing to read logs from"
        description={`Argo CD reports no pods or workloads on ${target.clusterName} yet. Sync the application, then come back.`}
      />
    )
  }

  return (
    <div className="logs-tab">
      <h2 className="sr-only">Logs on {target.clusterName}</h2>
      <LogViewer
        key={`${target.id}/${resourceKey(resource)}`}
        onboardingId={onboardingId}
        targetId={target.id}
        resource={resource}
        pickers={
          <ResourcePicker
            resource={resource}
            candidates={candidates}
            onPick={(next) => setPicked(resourceKey(next))}
          />
        }
        end={<Link to={logsPageHref(onboardingId, target.id, resource)}>Full screen</Link>}
      />
    </div>
  )
}
