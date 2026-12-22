import type { NodePool } from '../../api/inventory'
import { Button } from '../../components/ui/Button'
import { Status } from '../../components/ui/Status'
import { autoscalingWord, poolCapacity } from './node-pools'
import type { NodePoolScaling } from './useNodePoolScaling'

/** One row per node pool; Scale opens a number field under its own row only. */
export function NodePools({ pools, scaling }: { pools: NodePool[]; scaling: NodePoolScaling }) {
  return (
    <ul className="node-pools">
      {pools.map((pool) => (
        <NodePoolRow key={pool.id} pool={pool} scaling={scaling} />
      ))}
    </ul>
  )
}

function NodePoolRow({ pool, scaling }: { pool: NodePool; scaling: NodePoolScaling }) {
  const { editing, invalid } = scaling
  const open = editing?.poolId === pool.id
  const inFlight = scaling.scalingPoolId === pool.id
  const busy = scaling.submitting || inFlight
  const formId = `scale-${pool.id}`
  const errorId = `${formId}-error`
  const unchanged = editing?.value.trim() === String(pool.desiredCount)

  return (
    <li className="node-pool">
      <div className="node-pool-row">
        <div className="node-pool-name">
          <strong>{pool.name}</strong>
          <span className="node-pool-note">
            {pool.machineType ? (
              <span className="mono">{pool.machineType}</span>
            ) : (
              'Machine type not reported'
            )}
          </span>
        </div>
        <div className="node-pool-size">
          <span className="num">{poolCapacity(pool)}</span>
          <span className="node-pool-note">{autoscalingWord(pool)}</span>
        </div>
        <Status domain="cluster" status={inFlight ? 'scaling' : pool.status} />
        {pool.scalable && (
          <Button
            size="sm"
            aria-label={`Scale ${pool.name}`}
            aria-expanded={open}
            aria-controls={open ? formId : undefined}
            disabled={busy}
            onClick={() => scaling.toggle(pool)}
          >
            Scale
          </Button>
        )}
      </div>
      {(pool.zones ?? []).length > 0 && (
        <p className="node-pool-note">Zones {pool.zones.join(', ')}</p>
      )}
      {!pool.scalable && (
        <p className="node-pool-note">
          Cannot be scaled here. {pool.unavailableReason || 'The provider gave no reason.'}
        </p>
      )}
      {open && (
        <form
          className="node-pool-scale"
          id={formId}
          // The message below names the bounds; the browser's own would beat it.
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            if (!unchanged && !busy) scaling.review(pool)
          }}
        >
          <label className="field">
            <span>Desired nodes</span>
            <input
              className="input"
              type="number"
              min={pool.minCount ?? 0}
              max={pool.maxCount ?? undefined}
              step="1"
              value={editing.value}
              disabled={busy}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => scaling.change(event.target.value)}
            />
          </label>
          <Button type="submit" variant="primary" disabled={unchanged || busy}>
            Review scale
          </Button>
          <Button variant="ghost" onClick={() => scaling.toggle(pool)}>
            Cancel
          </Button>
          {pool.autoscaling !== 'disabled' && (
            <p className="node-pool-note">Autoscaling may change this size later.</p>
          )}
          {invalid && (
            <p className="field-error" id={errorId} role="alert">
              {invalid}
            </p>
          )}
        </form>
      )}
    </li>
  )
}
