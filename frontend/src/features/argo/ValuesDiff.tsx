import { useCallback } from 'react'
import { getRevisionValues } from '../../api/argo'
import { DiffView } from '../../components/ui/DiffView'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { usePolledResource } from '../../hooks/usePolledResource'
import { plural } from '../../lib/format'
import { shortSha } from './operation-phases'
import { diffStats, toDiffLines, unifiedValuesDiff } from './values-diff'
import './argo.css'

type Props = {
  onboardingId: string
  fromSha: string
  toSha: string
  fromLabel?: string
  toLabel?: string
  /** Accessible name for the diff. */
  label: string
}

/** The values file at two commits, as a unified diff. */
export function ValuesDiff({ onboardingId, fromSha, toSha, fromLabel, toLabel, label }: Props) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [from, to] = await Promise.all([
        getRevisionValues(onboardingId, fromSha, signal),
        getRevisionValues(onboardingId, toSha, signal),
      ])
      return {
        lines: unifiedValuesDiff(from.valuesYaml, to.valuesYaml),
        hidden: hiddenValues(from.redactedKeys, to.redactedKeys),
      }
    },
    [onboardingId, fromSha, toSha],
  )
  const query = usePolledResource(load)

  if (query.loading) return <LoadingState label="Loading values…" shape="rows" rows={3} />
  if (query.error || !query.data) {
    return (
      <ErrorState
        compact
        title="The values diff could not be loaded"
        message={query.error?.message}
        onRetry={() => void query.reload()}
      />
    )
  }

  const { lines, hidden } = query.data
  const range = `${fromLabel ?? shortSha(fromSha)} → ${toLabel ?? shortSha(toSha)}`
  // A withheld file arrives empty. Diffing it would show the other commit's
  // whole file as added or deleted, which is not what a rollback would do.
  if (hidden === 'all') {
    return (
      <figure className="values-diff" aria-label={label}>
        <figcaption className="values-diff-head">
          <span className="mono">{range}</span>
          <span role="note">
            These versions cannot be compared here, because at least one could not be checked safely
            for secrets
          </span>
        </figcaption>
      </figure>
    )
  }
  const stats = diffStats(lines)
  const unchanged = stats.added + stats.removed === 0
  // A redacted value reads the same at both commits whether or not it changed,
  // and the server drops comments, so an empty diff never proves the files equal.
  const same =
    hidden === null
      ? 'No values changed; comments are not compared'
      : 'No visible changes; hidden values may differ'
  return (
    <figure className="values-diff" aria-label={label}>
      <figcaption className="values-diff-head">
        <span className="mono">{range}</span>
        <span className="num">{unchanged ? same : `+${stats.added} −${stats.removed}`}</span>
        {hidden !== null && (
          <span role="note">
            {`${plural(hidden, 'secret-looking value')} ${hidden === 1 ? 'is' : 'are'} hidden`}
            {!unchanged && ' and may differ'}
          </span>
        )}
      </figcaption>
      {lines.length > 0 && <DiffView lines={toDiffLines(lines)} label={`${label}, lines`} />}
    </figure>
  )
}

/**
 * How many distinct values the server redacted across both commits — changes
 * to them cannot show in the diff — `all` when a file was withheld whole, or
 * null when nothing is hidden.
 */
function hiddenValues(from: string[], to: string[]): number | 'all' | null {
  const keys = new Set([...from, ...to])
  if (keys.has('*')) return 'all'
  return keys.size > 0 ? keys.size : null
}
