import { useMemo, useState } from 'react'
import {
  terminateTargetOperation,
  type ArgoAppStatus,
  type ArgoOperationResource,
} from '../../api/argo'
import { errorMessage } from '../../api/client'
import type { ApplicationDeployment, ApplicationOnboarding } from '../../api/onboarding'
import { ChevronDownIcon } from '../../components/icons'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { CopyButton } from '../../components/ui/CopyButton'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { Section } from '../../components/ui/Section'
import { Status } from '../../components/ui/Status'
import { StatusMark } from '../../components/ui/StatusMark'
import { Timestamp } from '../../components/ui/Timestamp'
import { useToast } from '../../components/ui/toast-context'
import { plural } from '../../lib/format'
import { LogsSheet } from '../log-viewer/LogsSheet'
import { ElapsedTime } from './ElapsedTime'
import { valuesCommitUrl } from './links'
import {
  deriveOperationSteps,
  initiatorLabel,
  isFailedResource,
  isInFlightPhase,
  operationOutcome,
  operationProgressText,
  resourceResultMeta,
  shortSha,
  valuesRevisionOf,
} from './operation-phases'
import { OperationResults } from './OperationResults'
import { PhaseStepper } from './PhaseStepper'
import './argo.css'

type Props = {
  record: ApplicationOnboarding
  target: ApplicationDeployment
  status: ArgoAppStatus | undefined
  error: Error | null
  onReload: () => void
  /** Terminate and rollback are hidden when the server turns mutations off. */
  consoleMutations: boolean
  /** Opens the sync dialog with this target ticked. */
  onSync: () => void
  /** Re-runs the failed sync on this target only. */
  onRetry: () => void
  /** The retry would repeat Force, so it opens the sync dialog first. */
  retryAsks: boolean
  retrying: boolean
  /** A terminate was accepted; the status should be polled closely. */
  onTerminated: () => void
}

/** "11 resources synced" when that is true of all of them. */
function settledLabel(resources: ArgoOperationResource[]) {
  const count = plural(resources.length, 'resource')
  return resources.every((resource) => resourceResultMeta(resource).tone === 'ok')
    ? `${count} synced`
    : `${plural(resources.length, 'other resource')}`
}

/**
 * The last (or current) Argo CD sync on one cluster: where it is, what it did
 * to each resource, and the controls that act on it. A failure leads with its
 * reason; what went well folds away underneath.
 */
export function OperationPanel({
  record,
  target,
  status,
  error,
  onReload,
  consoleMutations,
  onSync,
  onRetry,
  retryAsks,
  retrying,
  onTerminated,
}: Props) {
  const toast = useToast()
  const [showSettled, setShowSettled] = useState(false)
  const [confirmingTerminate, setConfirmingTerminate] = useState(false)
  const [terminating, setTerminating] = useState(false)
  const [logResource, setLogResource] = useState<ArgoOperationResource | null>(null)

  // The API refuses to sync an offboarded release.
  const offboarded = record.status === 'offboarded'
  const operation = status?.operation ?? null
  const steps = useMemo(() => (operation ? deriveOperationSteps(operation) : []), [operation])

  async function terminate() {
    setTerminating(true)
    try {
      await terminateTargetOperation(record.id, target.id)
      setConfirmingTerminate(false)
      toast.info(`Terminating the sync on ${target.clusterName}.`)
      onTerminated()
    } catch (reason) {
      setConfirmingTerminate(false)
      toast.error(errorMessage(reason, 'The sync could not be terminated.'))
      onReload()
    } finally {
      setTerminating(false)
    }
  }

  if (!status) {
    if (error) {
      return (
        <ErrorState
          titleAs="h2"
          title={`Argo CD state for ${target.clusterName} could not be loaded`}
          message={error.message}
          onRetry={onReload}
        />
      )
    }
    return <LoadingState label="Loading sync status…" shape="rows" rows={4} />
  }

  const stale = error && (
    <Banner tone="error" title="Sync status could not be refreshed" onRetry={onReload}>
      {error.message}
    </Banner>
  )
  const conditions = status.conditions.length > 0 && (
    <Section title="Conditions" className="op-conditions">
      <ul>
        {status.conditions.map((condition, index) => (
          <li key={`${condition.type}-${index}`}>
            <StatusMark tone="warn" />
            <div>
              <strong>{condition.type}</strong>
              <p>{condition.message}</p>
            </div>
            {condition.lastTransitionTime && (
              <Timestamp value={condition.lastTransitionTime} className="subtle" />
            )}
          </li>
        ))}
      </ul>
    </Section>
  )
  const images = status.images.length > 0 && (
    <Section title="Images" className="op-images">
      <ul>
        {status.images.map((image) => (
          <li key={image}>
            <span className="mono">{image}</span>
            <CopyButton value={image} label={`image ${image}`} />
          </li>
        ))}
      </ul>
    </Section>
  )

  if (!operation) {
    return (
      <div className="op-panel">
        {stale}
        {conditions}
        <EmptyState
          titleAs="h2"
          title={
            offboarded
              ? `No sync to show on ${target.clusterName}`
              : `No sync has run on ${target.clusterName} yet`
          }
          description={
            offboarded
              ? 'This release is offboarded, so there is nothing to sync.'
              : 'Argo CD keeps the last sync of each application. Start one to watch it here.'
          }
          action={
            offboarded ? undefined : (
              <Button variant="primary" onClick={onSync}>
                Sync {target.clusterName}
              </Button>
            )
          }
        />
        {images}
      </div>
    )
  }

  const outcome = operationOutcome(operation)
  const running = isInFlightPhase(operation.phase)
  const broken = outcome === 'failed' || outcome === 'terminated'
  const valuesSha = valuesRevisionOf(operation.revisions)
  const commitUrl = valuesCommitUrl(record.valuesRepositoryUrl, valuesSha)
  const failures = operation.resources.filter(isFailedResource)
  const settled = operation.resources.filter((resource) => !isFailedResource(resource))
  const failedStep = steps.find((step) => step.state === 'failed' && step.id !== 'result')
  // A sync that went well has nothing to fold away from; a broken one does.
  const folded = broken && settled.length > 0
  const name = operation.dryRun ? 'Dry run' : running ? 'Sync' : 'Last sync'

  return (
    <div className="op-panel">
      {stale}
      <section className="op-summary" aria-labelledby={`operation-${target.id}`}>
        <header className="op-head">
          <h2 id={`operation-${target.id}`}>
            {name} on {target.clusterName}
          </h2>
          <Status
            domain="operation"
            status={operation.phase}
            label={outcome === 'terminated' ? 'Terminated' : undefined}
            tone={outcome === 'terminated' ? 'warn' : undefined}
          />
          <div className="op-actions">
            {running && consoleMutations && outcome !== 'terminating' && (
              <Button variant="danger" size="sm" onClick={() => setConfirmingTerminate(true)}>
                Terminate
              </Button>
            )}
            {!running && !offboarded && (
              <Button size="sm" onClick={onSync}>
                Sync…
              </Button>
            )}
            {broken && !operation.dryRun && !offboarded && (
              <Button size="sm" variant="primary" loading={retrying} onClick={onRetry}>
                {retryAsks ? 'Retry…' : 'Retry'}
              </Button>
            )}
          </div>
        </header>

        {broken && (
          <div className="op-failure">
            {operation.message && <p>{operation.message}</p>}
            {failedStep && (
              <p className="subtle">
                Stopped in the {failedStep.label} phase
                {failures.length > 0 && `, ${plural(failures.length, 'resource')} failed`}.
              </p>
            )}
          </div>
        )}
        {running && (
          <div className="op-progress">
            <p className="num">
              <strong>{operationProgressText(operation)}</strong>
              {operation.message && <span className="muted">{operation.message}</span>}
            </p>
            <PhaseStepper steps={steps} />
          </div>
        )}

        <dl className="op-facts">
          <div>
            <dt>{running ? 'Elapsed' : 'Took'}</dt>
            <dd>
              <ElapsedTime
                startedAt={operation.startedAt}
                finishedAt={operation.finishedAt}
                running={running}
              />
            </dd>
          </div>
          <div>
            <dt>Started</dt>
            <dd>
              <Timestamp value={operation.startedAt} fallback="Not reported" />
            </dd>
          </div>
          <div>
            <dt>By</dt>
            <dd>{initiatorLabel(operation.initiatedBy)}</dd>
          </div>
          <div>
            <dt>Values</dt>
            <dd className="mono">
              {commitUrl ? (
                <a href={commitUrl} target="_blank" rel="noreferrer" title={valuesSha}>
                  {shortSha(valuesSha)}
                </a>
              ) : (
                valuesSha || 'Not reported'
              )}
            </dd>
          </div>
          <div>
            <dt>Prune</dt>
            <dd>{operation.prune ? 'On' : 'Off'}</dd>
          </div>
          {operation.retryCount > 0 && (
            <div>
              <dt>Retries</dt>
              <dd className="num">{operation.retryCount}</dd>
            </div>
          )}
        </dl>
      </section>

      {broken && conditions}

      {failures.length > 0 && (
        <OperationResults
          title={plural(failures.length, 'failed resource')}
          label={`Failed resources on ${target.clusterName}`}
          resources={failures}
          onLogs={setLogResource}
        />
      )}
      {folded && (
        <button
          type="button"
          className="op-fold"
          aria-expanded={showSettled}
          onClick={() => setShowSettled(!showSettled)}
        >
          {settledLabel(settled)}
          <ChevronDownIcon aria-hidden="true" />
        </button>
      )}
      {settled.length > 0 && (!folded || showSettled) && (
        <OperationResults
          title={folded ? 'Other resources' : plural(settled.length, 'resource')}
          label={`Sync results on ${target.clusterName}`}
          resources={settled}
          onLogs={setLogResource}
        />
      )}
      {operation.resources.length === 0 && (
        <p className="op-none">
          {running
            ? 'No resources reported yet. Argo CD lists them as it applies them.'
            : 'Argo CD reported no resources for this sync.'}
        </p>
      )}

      {!broken && conditions}
      {images}

      <ConfirmDialog
        open={confirmingTerminate}
        onOpenChange={setConfirmingTerminate}
        danger
        title={`Terminate the sync on ${target.clusterName}?`}
        description="Argo CD stops applying resources and marks the sync failed. Anything already applied stays applied, and a running hook Job is not rolled back."
        confirmLabel="Terminate sync"
        submittingLabel="Terminating…"
        submitting={terminating}
        onConfirm={() => void terminate()}
      />

      {logResource && (
        <LogsSheet
          onboardingId={record.id}
          targetId={target.id}
          clusterName={target.clusterName}
          resource={{
            kind: logResource.kind,
            name: logResource.name,
            namespace: logResource.namespace,
          }}
          onClose={() => setLogResource(null)}
        />
      )}
    </div>
  )
}
