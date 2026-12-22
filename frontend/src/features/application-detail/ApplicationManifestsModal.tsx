import { useMemo, useState } from 'react'
import type { ApplicationDeployment, ResourceNode } from '../../api/onboarding'
import { ManifestCode } from '../../components/ManifestCode'
import { Button } from '../../components/ui/Button'
import { Dialog, DialogClose } from '../../components/ui/Dialog'
import { DialogFooter, DialogHeader } from '../../components/ui/DialogParts'
import { DiffView } from '../../components/ui/DiffView'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { Select, Switch } from '../../components/ui/Field'
import { LoadingState } from '../../components/ui/LoadingState'
import { Status } from '../../components/ui/Status'
import { StatusMark } from '../../components/ui/StatusMark'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { maxWidth } from '../../lib/breakpoints'
import { middleTruncate, plural } from '../../lib/format'
import { prepareManifestPair } from '../../lib/resource-diff'
import { diffStats, toDiffLines, unifiedDiff, unifiedValuesDiff } from '../argo/values-diff'
import { isDrifted, useManifests } from './useManifests'
import './manifests.css'

type Props = {
  onboardingId: string
  targets: ApplicationDeployment[]
  /** The cluster the page is on, compared first. */
  initialTargetId?: string
  onClose: () => void
}

/**
 * What Git renders beside what each cluster runs. Resources that differ come
 * first, and a diff folds what is the same, so it opens on a difference.
 */
export function ApplicationManifestsModal({
  onboardingId,
  targets,
  initialTargetId,
  onClose,
}: Props) {
  const [targetId, setTargetId] = useState(initialTargetId ?? targets[0]?.id ?? '')
  const [hideGenerated, setHideGenerated] = useState(true)
  const [showSame, setShowSame] = useState(false)
  const isPhone = useMediaQuery(maxWidth('sm'))
  const target = targets.find((candidate) => candidate.id === targetId) ?? targets[0]
  const { nodes, selected, select, manifests, error, loading, reload } = useManifests(
    onboardingId,
    target?.id ?? '',
  )

  if (!target) return null
  const drifted = nodes.filter(isDrifted).length

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()} size="xl" className="manifests-modal">
      <DialogHeader
        title="Kubernetes manifests"
        description="What Git renders, beside what the cluster is running."
        closeLabel="Close manifests"
      />

      <div className="manifests-controls">
        {targets.length > 1 && (
          <label>
            <span>Cluster</span>
            <Select value={target.id} onChange={(event) => setTargetId(event.target.value)}>
              {targets.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.clusterName}
                </option>
              ))}
            </Select>
          </label>
        )}
        {isPhone && nodes.length > 0 && (
          <label>
            <span>Resource</span>
            <Select value={selected?.uid} onChange={(event) => select(event.target.value)}>
              {nodes.map((node) => (
                <option key={node.uid} value={node.uid}>
                  {node.kind} {node.name}
                  {isDrifted(node) ? ' (out of sync)' : ''}
                </option>
              ))}
            </Select>
          </label>
        )}
        <Switch
          label="Hide generated fields"
          checked={hideGenerated}
          onChange={(event) => setHideGenerated(event.target.checked)}
        />
        <Switch
          label="Show unchanged lines"
          checked={showSame}
          onChange={(event) => setShowSame(event.target.checked)}
        />
      </div>

      <div className="manifests-body">
        {!isPhone && nodes.length > 0 && (
          <ResourceList nodes={nodes} selectedUid={selected?.uid} onSelect={select} />
        )}
        <div className="manifests-pane">
          {error ? (
            <ErrorState
              compact
              title={
                nodes.length === 0 ? 'Resources could not be loaded' : 'The manifest is unavailable'
              }
              message={error}
              onRetry={reload}
            />
          ) : loading ? (
            <LoadingState label="Loading desired and live manifests…" rows={5} columns={2} />
          ) : selected && manifests ? (
            <Comparison
              key={selected.uid}
              node={selected}
              clusterName={target.clusterName}
              desired={manifests.desired}
              live={manifests.live}
              hideGenerated={hideGenerated}
              showSame={showSame}
              split={!isPhone}
            />
          ) : (
            <EmptyState
              compact
              title="No resources reported"
              description={`Argo CD has not reported any objects on ${target.clusterName} yet.`}
            />
          )}
        </div>
      </div>

      <DialogFooter
        note={
          nodes.length > 0
            ? `${plural(nodes.length, 'resource')}${drifted > 0 ? `, ${drifted} out of sync` : ''}`
            : undefined
        }
      >
        <DialogClose asChild>
          <Button>Close</Button>
        </DialogClose>
      </DialogFooter>
    </Dialog>
  )
}

function ResourceList({
  nodes,
  selectedUid,
  onSelect,
}: {
  nodes: ResourceNode[]
  selectedUid?: string
  onSelect: (uid: string) => void
}) {
  return (
    <nav className="manifests-list" aria-label="Resource manifests">
      <ul>
        {nodes.map((node) => (
          <li key={node.uid}>
            <button
              type="button"
              aria-current={node.uid === selectedUid || undefined}
              aria-label={`${node.kind} ${node.name}${isDrifted(node) ? ', out of sync' : ''}`}
              title={node.name}
              onClick={() => onSelect(node.uid)}
            >
              <span className="cell-stack">
                <span className="truncate">{middleTruncate(node.name, 30)}</span>
                <small>{node.kind}</small>
              </span>
              {isDrifted(node) && <StatusMark tone="warn" />}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Comparison({
  node,
  clusterName,
  desired,
  live,
  hideGenerated,
  showSame,
  split,
}: {
  node: ResourceNode
  clusterName: string
  desired: string
  live: string
  hideGenerated: boolean
  showSame: boolean
  split: boolean
}) {
  const pair = useMemo(
    () => prepareManifestPair(desired, live, hideGenerated),
    [desired, live, hideGenerated],
  )
  const { lines, changes } = useMemo(() => {
    const all = unifiedDiff(pair.desired, pair.live)
    const stats = diffStats(all)
    const changed = stats.added + stats.removed
    return {
      changes: changed,
      lines: toDiffLines(
        showSame || changed === 0 ? all : unifiedValuesDiff(pair.desired, pair.live),
      ),
    }
  }, [pair, showSame])
  const name = `Manifest diff for ${node.name}`

  // A controller-made object has no Helm side to compare, so a diff would be
  // half empty: show the live object as plain YAML instead.
  if (!desired.trim()) {
    return (
      <section className="manifests-comparison" aria-label={name}>
        <p className="manifests-summary">
          Generated by a Kubernetes controller, so there is no Helm output to compare.
        </p>
        <ManifestCode code={pair.live} label={`Live YAML for ${node.name} on ${clusterName}`} />
      </section>
    )
  }
  return (
    <section className="manifests-comparison" aria-label={name}>
      <p className="manifests-summary">
        {changes === 0 ? (
          <Status domain="sync" status="Synced" label="Matches Git" />
        ) : (
          <Status domain="sync" status="OutOfSync" label={plural(changes, 'changed line')} />
        )}
        {hideGenerated && (
          <span className="muted">Runtime metadata and defaulted fields are hidden</span>
        )}
      </p>
      {split ? (
        <div className="manifests-sides" aria-hidden="true">
          <span>Git, rendered by Helm</span>
          <span>{clusterName}</span>
        </div>
      ) : (
        <p className="manifests-key">− in Git, + on {clusterName}</p>
      )}
      <DiffView split={split} lines={lines} label={`Git and ${clusterName}, ${node.name}`} />
    </section>
  )
}
