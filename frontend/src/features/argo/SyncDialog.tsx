import { useId, useState } from 'react'
import { defaultSyncOptions, type ArgoAppStatus, type SyncOptions } from '../../api/argo'
import type { ApplicationOnboarding } from '../../api/onboarding'
import { SyncLink } from '../../components/SyncLink'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { DialogBody, DialogFooter, DialogHeader } from '../../components/ui/DialogParts'
import { Checkbox } from '../../components/ui/Field'
import { compareTargets } from '../../lib/status'
import { isInFlightPhase } from './operation-phases'
import { describeSync, syncActionLabel } from './sync-summary'
import './argo.css'

type Props = {
  record: ApplicationOnboarding
  statuses: Record<string, ArgoAppStatus | undefined>
  /** Targets ticked when the dialog opens; every target when omitted. */
  initialTargetIds?: string[]
  /** Options ticked when the dialog opens, e.g. those of a sync being retried. */
  initialOptions?: SyncOptions
  submitting: boolean
  onClose: () => void
  onSubmit: (options: SyncOptions) => void
}

/**
 * The options Argo CD's own sync panel offers, minus the ones that do not
 * apply to a generated app. Mount it only while open: its state is the
 * request being composed, and a fresh mount starts from the initial props.
 */
export function SyncDialog({
  record,
  statuses,
  initialTargetIds,
  initialOptions = defaultSyncOptions,
  submitting,
  onClose,
  onSubmit,
}: Props) {
  const [selected, setSelected] = useState<string[]>(
    initialTargetIds?.length ? initialTargetIds : record.targets.map((target) => target.id),
  )
  const [options, setOptions] = useState(initialOptions)
  const summaryId = useId()

  const set = (key: keyof typeof defaultSyncOptions) => (checked: boolean) =>
    setOptions((current) => ({ ...current, [key]: checked }))
  const toggleTarget = (id: string, checked: boolean) =>
    setSelected((current) =>
      checked ? [...current, id] : current.filter((targetId) => targetId !== id),
    )

  const targets = [...record.targets].sort(compareTargets)
  const chosen = record.targets.filter((target) => selected.includes(target.id))
  const everyTarget = chosen.length === record.targets.length
  const summary = describeSync(
    options,
    chosen.map((target) => target.clusterName),
    record.valuesRevision,
  )

  function submit() {
    if (chosen.length === 0) return
    // All targets is the server default; sending none keeps that request
    // identical to a plain sync.
    onSubmit({ ...options, targetIds: everyTarget ? [] : chosen.map((target) => target.id) })
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      size="md"
      dismissible={!submitting}
      className="sync-dialog"
    >
      <DialogHeader
        title={`Sync ${record.name}`}
        kicker={`${record.environment}, ${record.region}`}
        description="KubeOps applications already sync, prune and self-heal on their own. This applies Git now instead of waiting."
        closeLabel="Close"
      />
      <DialogBody>
        <fieldset className="sync-fieldset">
          <legend className="sr-only">Clusters</legend>
          <div className="sync-fieldset-head">
            <span aria-hidden="true">Clusters</span>
            {record.targets.length > 1 && (
              <button
                type="button"
                className="link-button"
                onClick={() =>
                  setSelected(everyTarget ? [] : record.targets.map((target) => target.id))
                }
              >
                {everyTarget ? 'Clear all' : 'Select all'}
              </button>
            )}
          </div>
          <ul className="sync-targets">
            {targets.map((target) => {
              const status = statuses[target.id]
              return (
                <li key={target.id} className="sync-target">
                  <Checkbox
                    checked={selected.includes(target.id)}
                    onChange={(event) => toggleTarget(target.id, event.target.checked)}
                    label={target.clusterName}
                    description={target.region}
                  />
                  <SyncLink
                    sync={status?.sync.status || target.syncStatus}
                    health={status?.health.status || target.healthStatus}
                    running={isInFlightPhase(status?.operation?.phase)}
                  />
                </li>
              )
            })}
          </ul>
        </fieldset>

        <fieldset className="sync-fieldset">
          <legend className="sync-fieldset-head">Options</legend>
          <Checkbox
            checked={options.prune}
            onChange={(event) => set('prune')(event.target.checked)}
            label="Prune"
            description="Delete resources that are no longer in Git."
          />
          <Checkbox
            checked={options.dryRun}
            onChange={(event) => set('dryRun')(event.target.checked)}
            label="Dry run"
            description="Report what would change in the Sync tab and apply nothing."
          />
          <Checkbox
            checked={options.applyOutOfSyncOnly}
            onChange={(event) => set('applyOutOfSyncOnly')(event.target.checked)}
            label="Apply out-of-sync only"
            description="Skip resources that already match Git."
          />
          <Checkbox
            checked={options.force}
            onChange={(event) => set('force')(event.target.checked)}
            label="Force"
            description="Delete and recreate resources that cannot be patched."
          />
          {options.force && !options.dryRun && (
            <p className="dialog-warning" role="note">
              Force replaces objects outright. Workloads can restart and briefly go unavailable, and
              anything not in Git on those objects is lost.
            </p>
          )}
        </fieldset>

        <p className="sync-summary" id={summaryId} aria-live="polite">
          {summary}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button disabled={submitting} onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={submitting}
          disabled={chosen.length === 0}
          aria-describedby={summaryId}
          onClick={submit}
        >
          {syncActionLabel(options.dryRun, chosen.length)}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
