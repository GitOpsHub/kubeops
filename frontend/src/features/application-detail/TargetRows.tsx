import { useId, useState, type Ref } from 'react'
import { Link } from 'react-router-dom'
import type { ArgoAppStatus } from '../../api/argo'
import type { ApplicationDeployment } from '../../api/onboarding'
import { SyncLink } from '../../components/SyncLink'
import { ErrorText } from '../../components/ui/ErrorText'
import { Status } from '../../components/ui/Status'
import { errorReason } from '../../lib/error-text'
import { compareTargets } from '../../lib/status'
import { logsPageHref } from '../log-viewer/logs-link'
import { operationNote } from './application-detail'
import { useChangeFlash } from './useChangeFlash'

/** Rows shown before the rest fold behind a button. */
const visibleRows = 6

type Props = {
  onboardingId: string
  targets: ApplicationDeployment[]
  statuses: Record<string, ArgoAppStatus | undefined>
  selectedId: string
  onSelect: (targetId: string) => void
  /** Opens the Sync tab on a target. */
  onOpenSync: (targetId: string) => void
  ref?: Ref<HTMLDivElement>
}

/**
 * Where the release runs, worst first, and the choice of cluster for every tab
 * below. Argo CD links go through the backend proxy, which attaches the API
 * token, so nothing here handles Argo CD credentials.
 */
export function TargetRows({
  onboardingId,
  targets,
  statuses,
  selectedId,
  onSelect,
  onOpenSync,
  ref,
}: Props) {
  const name = useId()
  const [showAll, setShowAll] = useState(false)
  const sorted = [...targets].sort(compareTargets)
  // The selected row is always among them, wherever it ranks.
  const shown =
    showAll || sorted.length <= visibleRows
      ? sorted
      : sorted.filter((target, index) => index < visibleRows || target.id === selectedId)
  const hidden = sorted.length - shown.length
  const selectable = targets.length > 1

  if (targets.length === 0) return null
  return (
    <div className="target-rows" ref={ref}>
      <div
        {...(selectable
          ? { role: 'radiogroup', 'aria-label': 'Choose a cluster' }
          : { role: 'group', 'aria-label': 'Cluster' })}
      >
        {shown.map((target) => (
          <TargetRow
            key={target.id}
            onboardingId={onboardingId}
            target={target}
            status={statuses[target.id]}
            radioName={selectable ? name : undefined}
            selected={target.id === selectedId}
            onSelect={() => onSelect(target.id)}
            onOpenSync={() => onOpenSync(target.id)}
          />
        ))}
      </div>
      {(hidden > 0 || (showAll && sorted.length > visibleRows)) && (
        <button type="button" className="target-more" onClick={() => setShowAll(!showAll)}>
          {hidden > 0 ? `Show ${hidden} more` : 'Show fewer'}
        </button>
      )}
    </div>
  )
}

function TargetRow({
  onboardingId,
  target,
  status,
  radioName,
  selected,
  onSelect,
  onOpenSync,
}: {
  onboardingId: string
  target: ApplicationDeployment
  status: ArgoAppStatus | undefined
  /** Absent when there is only one cluster, so nothing to choose. */
  radioName?: string
  selected: boolean
  onSelect: () => void
  onOpenSync: () => void
}) {
  const changed = useChangeFlash(target.healthStatus)
  const note = operationNote(status?.operation)
  const classes = [
    'target-row',
    radioName && selected && 'is-selected',
    radioName && 'is-selectable',
    changed && 'has-changed',
  ]
  return (
    <div
      className={classes.filter(Boolean).join(' ')}
      role="group"
      aria-label={`Deployment target ${target.clusterName}`}
    >
      <label className="target-name">
        {radioName && (
          <input
            type="radio"
            name={radioName}
            value={target.id}
            checked={selected}
            onChange={onSelect}
          />
        )}
        <span>{target.clusterName}</span>
      </label>
      <span className="target-region">{target.region}</span>
      {target.status === 'offboarded' ? (
        // Its resources are missing because they were removed on purpose.
        <span>Offboarded</span>
      ) : (
        <SyncLink
          sync={target.syncStatus}
          health={target.healthStatus}
          running={note?.running ?? false}
        />
      )}
      <span className="target-note">
        {note && (
          <button
            type="button"
            onClick={onOpenSync}
            aria-label={`${note.text} on ${target.clusterName}, open the Sync tab`}
          >
            <Status
              domain="operation"
              status={note.running ? 'Running' : 'Failed'}
              label={note.text}
            />
          </button>
        )}
      </span>
      <span className="target-links">
        <Link
          to={logsPageHref(onboardingId, target.id)}
          aria-label={`Logs for ${target.clusterName}`}
        >
          Logs
        </Link>
        {target.argoApplicationUrl && (
          <a
            href={target.argoApplicationUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${target.clusterName} in Argo CD`}
          >
            Argo CD
          </a>
        )}
      </span>
      {target.message && (
        <div className="target-message">
          {selected ? (
            <ErrorText message={target.message} lines={4} />
          ) : (
            <p className="truncate" title={target.message}>
              {errorReason(target.message)}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
