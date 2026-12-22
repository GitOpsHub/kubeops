import type { Cluster } from '../../api/inventory'
import { Status } from '../../components/ui/Status'
import { StatusMark } from '../../components/ui/StatusMark'
import { Timestamp } from '../../components/ui/Timestamp'
import { useSyncInterval } from '../../hooks/useAutoSync'
import { useNow } from '../../hooks/useNow'
import { isOlderThan, relativeTime } from '../../lib/format'
import { staleAfterMs } from '../../lib/providers'
import { clusterStatus, statusMeta, statusWord } from '../../lib/status'

/** Not seen by two syncs in a row: what is known of it is history. */
function useIsStale(cluster: Cluster) {
  const staleMs = staleAfterMs(useSyncInterval())
  const now = useNow()
  return !cluster.removedAt && isOlderThan(cluster.lastSeenAt, staleMs, now)
}

/**
 * A cluster's status, dated when it is too old to vouch for: "Active as of
 * 5h ago" is a different claim from "Active".
 */
export function ClusterStatus({ cluster, quiet = false }: { cluster: Cluster; quiet?: boolean }) {
  const now = useNow()
  const stale = useIsStale(cluster)
  const status = clusterStatus(cluster)
  if (!stale) return <Status domain="cluster" status={status} quiet={quiet} />
  return (
    <Status
      domain="cluster"
      status={status}
      tone="idle"
      quiet={quiet}
      label={`${statusWord('cluster', status)} as of ${relativeTime(cluster.lastSeenAt, now)}`}
    />
  )
}

/**
 * The word beside a quiet mark, for anything but a healthy cluster. Hidden from
 * assistive technology, which has the mark's own text.
 */
export function ClusterTrouble({ cluster }: { cluster: Cluster }) {
  const stale = useIsStale(cluster)
  const status = clusterStatus(cluster)
  const { tone } = statusMeta('cluster', status)
  if (tone === 'ok') return null
  return (
    <span className="cluster-trouble" data-tone={stale ? 'idle' : tone} aria-hidden="true">
      {statusWord('cluster', status)}
    </span>
  )
}

/** When a sync last found the cluster, marked once that is too long ago. */
export function LastSeen({ cluster }: { cluster: Cluster }) {
  const stale = useIsStale(cluster)
  return (
    <span className={stale ? 'last-seen is-stale' : 'last-seen'}>
      {stale && <StatusMark tone="warn" size={10} label="Out of date" />}
      <Timestamp value={cluster.lastSeenAt} />
    </span>
  )
}
