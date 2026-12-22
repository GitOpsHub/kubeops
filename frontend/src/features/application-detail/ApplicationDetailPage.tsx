import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { ArgoOperation, SyncOptions } from '../../api/argo'
import { getOnboardingDefaults, type ApplicationDeployment } from '../../api/onboarding'
import { SyncLink } from '../../components/SyncLink'
import { Banner } from '../../components/ui/Banner'
import { buttonClass } from '../../components/ui/button-class'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { PageHeader } from '../../components/ui/PageHeader'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { Tabs } from '../../components/ui/Tabs'
import { useToast } from '../../components/ui/toast-context'
import { usePolledResource } from '../../hooks/usePolledResource'
import { EventsFeed } from '../argo/EventsFeed'
import { OperationPanel } from '../argo/OperationPanel'
import { isInFlightPhase, operationOutcome } from '../argo/operation-phases'
import { RevisionHistory } from '../argo/RevisionHistory'
import { SyncDialog } from '../argo/SyncDialog'
import { useRetryOptions } from '../argo/useRetryOptions'
import { useTargetStatuses } from '../argo/useTargetStatus'
import { useWarningCount } from '../argo/useWarningCount'
import { ResourceExplorer } from '../resources/ResourceExplorer'
import { ApplicationTimeline } from './ApplicationTimeline'
import { ChartValuesPanel } from './ChartValuesPanel'
import { DetailHeader } from './DetailHeader'
import { LogsTab } from './LogsTab'
import { OffboardDialog } from './OffboardDialog'
import { ScaleDialog } from './ScaleDialog'
import { TargetRows } from './TargetRows'
import { useApplicationDetail } from './useApplicationDetail'
import { useDetailUrl } from './useDetailUrl'
import { useScrolledPast } from './useScrolledPast'
import './application-detail.css'

// The diff viewer is heavy and opened rarely, so it is its own chunk.
const ApplicationManifestsModal = lazy(() =>
  import('./ApplicationManifestsModal').then((module) => ({
    default: module.ApplicationManifestsModal,
  })),
)

export function ApplicationDetailPage() {
  const { id = '' } = useParams()
  const toast = useToast()
  const detail = useApplicationDetail(id)
  const { record, releases, releasesQuery, missing, action } = detail
  const [showingManifests, setShowingManifests] = useState(false)
  // Null while closed; otherwise what is ticked when it opens: every target
  // and the default options, unless given.
  const [syncDialog, setSyncDialog] = useState<{
    targetIds?: string[]
    options?: SyncOptions
  } | null>(null)

  const loadDefaults = useCallback((signal: AbortSignal) => getOnboardingDefaults(signal), [])
  const defaults = usePolledResource(loadDefaults)
  // An older API has no capabilities block; it had every action, so missing
  // means allowed.
  const consoleMutations = defaults.data?.capabilities?.consoleMutations ?? true

  const targets = useMemo(() => record?.targets ?? [], [record])
  const view = useDetailUrl(record?.id, targets)
  const selected = view.target
  const { ref: rowsRef, past: rowsPast } = useScrolledPast()

  const reloadReleases = releasesQuery.reload
  const settled = useCallback(
    (targetId: string, operation: ArgoOperation) => {
      const name = targets.find((target) => target.id === targetId)?.clusterName ?? 'a cluster'
      const outcome = operationOutcome(operation)
      if (operation.dryRun) {
        if (outcome === 'succeeded') {
          toast.success(`Dry run finished on ${name}.`, {
            description: 'Open the Sync tab to see what a sync would change.',
          })
        } else {
          toast.error(`Dry run failed on ${name}.`, { description: operation.message })
        }
      } else if (outcome === 'succeeded') {
        toast.success(`Sync succeeded on ${name}.`)
      } else if (outcome === 'terminated') {
        toast.info(`The sync on ${name} was terminated.`)
      } else {
        toast.error(`Sync failed on ${name}.`, { description: operation.message })
      }
      void reloadReleases()
    },
    [targets, toast, reloadReleases],
  )
  const targetIds = useMemo(() => targets.map((target) => target.id), [targets])
  const live = useTargetStatuses(record?.id ?? '', targetIds, { onSettled: settled })
  const retry = useRetryOptions(live.statuses)
  // The feed on show reports its own count, unless it is one object's.
  const scoped = Boolean(view.eventScope.uid || view.eventScope.name)
  const warnings = useWarningCount(
    record?.id ?? '',
    selected?.id ?? '',
    view.tab !== 'events' || scoped,
  )

  async function startSync(options: SyncOptions) {
    const ids = options.targetIds?.length ? options.targetIds : targetIds
    retry.expect(ids, options)
    const started = await detail.sync(options)
    if (started) {
      setSyncDialog(null)
      live.expectOperation()
    } else {
      retry.forget(ids)
    }
  }

  // Force deletes and recreates resources, so it is never repeated on one
  // click: the dialog says what it does and asks again.
  function retrySync(options: SyncOptions) {
    if (options.force) setSyncDialog({ targetIds: options.targetIds, options })
    else void startSync(options)
  }

  async function scale(replicas: number) {
    if (await detail.scale(replicas)) {
      view.selectTab('resources')
      live.expectOperation()
    }
  }

  if (missing) {
    return (
      <section className="page page--sheet" aria-labelledby="application-heading">
        <PageHeader id="application-heading" title="Application not found" />
        <EmptyState
          title="This onboarding no longer exists"
          description="It may have been removed, or the link is incorrect."
          action={
            <Link className={buttonClass('primary')} to="/applications">
              Back to applications
            </Link>
          }
        />
      </section>
    )
  }

  if (!record) {
    return (
      <section className="page page--sheet detail-pending">
        {releasesQuery.error ? (
          <>
            <ErrorState
              titleAs="h1"
              title="Application could not be loaded"
              message={releasesQuery.error.message}
              onRetry={() => void releasesQuery.reload()}
            />
            <p className="inset muted">This page keeps trying on its own.</p>
          </>
        ) : (
          <>
            <PageHeader title="Loading application…" />
            <LoadingState label="Loading application" rows={6} />
          </>
        )}
      </section>
    )
  }

  // Resources, sync, logs, and events live on one cluster at a time: the one
  // chosen in the rows above the tabs.
  const perTarget = (content: (target: ApplicationDeployment) => ReactNode) =>
    selected ? (
      content(selected)
    ) : (
      <EmptyState
        titleAs="h2"
        title="No deployment targets"
        description="Onboard this application to a cluster to see its resources."
      />
    )
  const selectedStatus = selected ? live.statuses[selected.id] : undefined
  const operation = selectedStatus?.operation

  return (
    <section className="page page--sheet application-detail" aria-labelledby="application-heading">
      <DetailHeader
        record={record}
        releases={releases}
        statuses={live.statuses}
        endpoints={detail.endpoints}
        action={action}
        refresh={
          <RefreshIndicator
            lastUpdated={releasesQuery.lastUpdated}
            refreshing={releasesQuery.refreshing}
            failed={Boolean(releasesQuery.error)}
          />
        }
        onRelease={(releaseId) => {
          setSyncDialog(null)
          detail.selectRelease(releaseId, view.tab)
        }}
        onManifests={() => setShowingManifests(true)}
        onSync={() => setSyncDialog({})}
        onScale={() => {
          detail.setScaleError('')
          detail.setScaling(true)
        }}
        onOffboard={() => detail.setConfirmingOffboard(true)}
        onOpenSync={view.openSync}
      />

      {releasesQuery.error && (
        <Banner
          tone="error"
          title="Status refresh failed"
          onRetry={() => void releasesQuery.reload()}
        >
          {releasesQuery.error.message}
        </Banner>
      )}

      <TargetRows
        ref={rowsRef}
        onboardingId={record.id}
        targets={targets}
        statuses={live.statuses}
        selectedId={selected?.id ?? ''}
        onSelect={view.selectTarget}
        onOpenSync={view.openSync}
      />

      <Tabs
        label="Application details"
        sticky
        activeId={view.tab}
        onChange={view.selectTab}
        end={
          rowsPast && selected ? (
            <span className="detail-tab-target">
              <strong className="truncate">{selected.clusterName}</strong>
              <SyncLink
                sync={selected.syncStatus}
                health={selected.healthStatus}
                running={isInFlightPhase(operation?.phase)}
                words="none"
              />
            </span>
          ) : undefined
        }
        items={[
          {
            id: 'resources',
            label: 'Resources',
            content: perTarget((target) => (
              <ResourceExplorer
                key={target.id}
                onboardingId={record.id}
                target={target}
                operationRunning={isInFlightPhase(operation?.phase)}
              />
            )),
          },
          {
            id: 'sync',
            label: 'Sync',
            content: perTarget((target) => (
              <OperationPanel
                key={target.id}
                record={record}
                target={target}
                status={selectedStatus}
                error={live.errors[target.id] ?? live.error}
                onReload={() => void live.reload()}
                consoleMutations={consoleMutations}
                onSync={() => setSyncDialog({ targetIds: [target.id] })}
                onRetry={() => retrySync(retry.optionsFor(target.id))}
                retryAsks={retry.optionsFor(target.id).force}
                retrying={action === 'sync'}
                onTerminated={live.expectOperation}
              />
            )),
          },
          {
            id: 'logs',
            label: 'Logs',
            content: perTarget((target) => (
              <LogsTab
                key={target.id}
                onboardingId={record.id}
                applicationName={record.name}
                target={target}
              />
            )),
          },
          {
            id: 'events',
            label: 'Events',
            count: warnings.count || undefined,
            content: perTarget((target) => (
              <EventsFeed
                key={target.id}
                onboardingId={record.id}
                target={target}
                scope={view.eventScope}
                onClearScope={view.clearScope}
                onWarnings={warnings.report}
              />
            )),
          },
          {
            id: 'history',
            label: 'History',
            content: (
              <RevisionHistory
                record={record}
                statuses={live.statuses}
                consoleMutations={consoleMutations}
                onRolledBack={(next) => {
                  detail.replaceRelease(next)
                  live.expectOperation()
                }}
              />
            ),
          },
          { id: 'chart', label: 'Chart & values', content: <ChartValuesPanel record={record} /> },
          {
            id: 'timeline',
            label: 'Timeline',
            content: <ApplicationTimeline record={record} statuses={live.statuses} />,
          },
        ]}
      />

      {showingManifests && (
        <Suspense fallback={null}>
          <ApplicationManifestsModal
            onboardingId={record.id}
            targets={record.targets}
            initialTargetId={selected?.id}
            onClose={() => setShowingManifests(false)}
          />
        </Suspense>
      )}

      {syncDialog && (
        <SyncDialog
          record={record}
          statuses={live.statuses}
          initialTargetIds={syncDialog.targetIds}
          initialOptions={syncDialog.options}
          submitting={action === 'sync'}
          onClose={() => setSyncDialog(null)}
          onSubmit={(options) => void startSync(options)}
        />
      )}

      <ScaleDialog
        key={`scale-${detail.scaling}`}
        record={record}
        open={detail.scaling}
        submitting={action === 'scale'}
        error={detail.scaleError}
        onClose={() => detail.setScaling(false)}
        onSubmit={(replicas) => void scale(replicas)}
        onError={detail.setScaleError}
      />

      <OffboardDialog
        key={`offboard-${detail.confirmingOffboard}`}
        record={record}
        open={detail.confirmingOffboard}
        submitting={action === 'offboard'}
        error={detail.offboardError}
        onClose={() => {
          detail.setConfirmingOffboard(false)
          detail.setOffboardError('')
        }}
        onConfirm={() => void detail.offboard()}
      />
    </section>
  )
}
