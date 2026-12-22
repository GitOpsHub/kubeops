import { useId } from 'react'
import type { ApplicationOnboarding } from '../../api/onboarding'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { plural } from '../../lib/format'

type Props = {
  record: ApplicationOnboarding
  open: boolean
  submitting: boolean
  /** Why the last attempt failed, kept beside the button that retries it. */
  error?: string
  onClose: () => void
  onConfirm: () => void
}

/**
 * Ordered the way the decision is made: what is about to happen, exactly
 * where, what survives it, and a typed confirmation — the same guard Argo CD
 * puts on deleting an application — so the destructive click is deliberate.
 */
export function OffboardDialog({ record, open, submitting, error, onClose, onConfirm }: Props) {
  const scopeId = useId()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      size="md"
      danger
      kicker={`${record.environment}, ${record.region}`}
      title={`Offboard ${record.name}?`}
      description={
        <>
          Argo CD deletes <strong>{record.name}</strong> and every resource it manages. This cannot
          be undone.
        </>
      }
      typeToConfirm={record.name}
      confirmLabel="Offboard application"
      submittingLabel="Offboarding…"
      submitting={submitting}
      error={error}
      onConfirm={onConfirm}
    >
      <section className="offboard-scope" aria-labelledby={scopeId}>
        <h3 id={scopeId}>Removed from {plural(record.targets.length, 'cluster')}</h3>
        <ul>
          {record.targets.map((target) => (
            <li key={target.id}>
              {target.clusterName} <span className="subtle">{target.region}</span>
            </li>
          ))}
        </ul>
      </section>

      <p>
        The GitHub repository and its values are kept, so the application can be onboarded again.
      </p>
    </ConfirmDialog>
  )
}
