import type { ReactNode } from 'react'
import type { Cluster } from '../../api/inventory'
import { ChevronRightIcon, ExternalLinkIcon } from '../../components/icons'
import { buttonClass } from '../../components/ui/button-class'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { FactList } from '../../components/ui/FactList'
import { LoadingState } from '../../components/ui/LoadingState'
import { Section } from '../../components/ui/Section'
import { Sheet } from '../../components/ui/Sheet'
import { Timestamp } from '../../components/ui/Timestamp'
import { plural } from '../../lib/format'
import { providerLabels, providerNames } from '../../lib/providers'
import { ClusterStatus, LastSeen } from './ClusterStatus'
import { accessLabels, metadataFacts, reportedNetworking } from './cluster-facts'
import { NodePools } from './NodePools'
import { useClusterDetails } from './useClusterDetails'
import { useNodePoolScaling } from './useNodePoolScaling'
import './cluster-drawer.css'

type Props = {
  clusterId: string
  /** The row it was opened from, when it is on the page. */
  row: Cluster | undefined
  onClose: () => void
}

export function ClusterDetailDrawer({ clusterId, row, onClose }: Props) {
  const { cluster, details, loading, error, load, argoAccess, argoError } = useClusterDetails(
    clusterId,
    row,
  )
  const scaling = useNodePoolScaling(clusterId, load)
  const { pending } = scaling

  const networking = details && reportedNetworking(details)
  const metadata = metadataFacts(cluster?.metadata)

  return (
    <>
      <Sheet
        open
        onOpenChange={(next) => !next && onClose()}
        className="cluster-detail-modal"
        title={cluster?.name ?? 'Cluster details'}
        kicker={
          cluster && (
            <span className="cluster-standing">
              <ClusterStatus cluster={cluster} />
              <span>
                Last seen <LastSeen cluster={cluster} />
              </span>
            </span>
          )
        }
        actions={
          argoAccess && (
            <a
              className={buttonClass('secondary', 'sm')}
              href={argoAccess.url}
              target="_blank"
              rel="noreferrer"
            >
              Open in Argo CD
              <ExternalLinkIcon />
            </a>
          )
        }
        closeLabel="Close cluster details"
      >
        <div className="dialog-body cluster-drawer-body">
          {cluster ? (
            <div className="cluster-identity">
              <FactList
                items={[
                  {
                    label: 'Kubernetes',
                    value: cluster.kubernetesVersion,
                    mono: Boolean(cluster.kubernetesVersion),
                  },
                  // Go sends null for a count it does not have; 0 is a count.
                  {
                    label: 'Nodes',
                    value: cluster.nodeCount === null ? null : String(cluster.nodeCount),
                  },
                  {
                    label: 'Provider',
                    value: `${providerNames[cluster.provider]} (${providerLabels[cluster.provider]})`,
                  },
                  { label: 'Location', value: cluster.location },
                  { label: 'Source', value: cluster.sourceName },
                  { label: 'API access', value: accessLabels[cluster.endpointAccess] },
                  { label: 'First seen', value: <Timestamp value={cluster.firstSeenAt} /> },
                  ...(cluster.removedAt
                    ? [{ label: 'Removed', value: <Timestamp value={cluster.removedAt} /> }]
                    : []),
                  {
                    label: 'Resource ID',
                    value: cluster.providerResourceId,
                    mono: true,
                    copy: true,
                  },
                ]}
              />
              {argoError && (
                <p className="cluster-argo-error">Argo CD access is unavailable. {argoError}</p>
              )}
            </div>
          ) : (
            loading && <LoadingState label="Loading cluster…" rows={5} columns={2} />
          )}

          {(cluster || !loading) && (
            <Section
              title="Node pools"
              level={3}
              flush
              meta={details && plural(details.nodePools.length, 'pool')}
            >
              {loading ? (
                <LoadingState label="Loading live capacity…" rows={3} columns={3} />
              ) : error ? (
                <ErrorState
                  compact
                  title="Live details could not be loaded"
                  message={error}
                  onRetry={() => void load()}
                  retryLabel="Retry"
                />
              ) : details?.nodePools.length ? (
                <NodePools pools={details.nodePools} scaling={scaling} />
              ) : (
                <EmptyState
                  compact
                  title="No node pools to manage"
                  description={
                    details?.capability.reason || 'No provider-managed node pools were found.'
                  }
                />
              )}
            </Section>
          )}

          {networking && (
            <Disclosure title="Networking" meta={plural(networking.reported.length, 'field')}>
              <FactList
                items={networking.reported.map(({ label, value, isId }) => ({
                  label,
                  value,
                  mono: isId,
                  copy: isId,
                }))}
              />
              {networking.reported.length === 0 ? (
                <p className="node-pool-note">
                  The provider reported no networking for this cluster.
                </p>
              ) : (
                networking.missing > 0 && (
                  <p className="node-pool-note">
                    {networking.missing} more{' '}
                    {networking.missing === 1 ? 'field was' : 'fields were'} not reported.
                  </p>
                )
              )}
            </Disclosure>
          )}
          {metadata.length > 0 && (
            <Disclosure title="Provider metadata" meta={plural(metadata.length, 'field')}>
              <FactList items={metadata.map((fact) => ({ ...fact, mono: true }))} />
            </Disclosure>
          )}
        </div>
      </Sheet>

      {/* A sibling of the sheet rather than a child of it. Radix stacks
          dismissable layers, so Escape here closes only this confirmation. */}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(next) => !next && scaling.cancel()}
        title={pending ? `Scale ${pending.pool.name}?` : ''}
        description={
          pending && (
            <>
              Changes the configured size on <strong>{cluster?.name}</strong> from{' '}
              {pending.pool.desiredCount} to {plural(pending.desiredCount, 'node')}.
            </>
          )
        }
        confirmLabel="Confirm scale"
        submittingLabel="Requesting…"
        submitting={scaling.submitting}
        onConfirm={() => void scaling.confirm()}
      >
        {pending && pending.desiredCount < pending.pool.desiredCount && (
          <p className="dialog-warning">Scaling down can evict workloads from removed nodes.</p>
        )}
        {pending && pending.pool.autoscaling !== 'disabled' && (
          <p className="dialog-warning">
            Autoscaling is {pending.pool.autoscaling} and may override this size.
          </p>
        )}
      </ConfirmDialog>
    </>
  )
}

/** Reference detail: there when wanted, one line until then. */
function Disclosure({
  title,
  meta,
  children,
}: {
  title: string
  meta: string
  children: ReactNode
}) {
  return (
    <details className="cluster-disclosure">
      <summary>
        <ChevronRightIcon aria-hidden="true" />
        <h3>{title}</h3>
        <span className="section-meta">{meta}</span>
      </summary>
      <div className="cluster-disclosure-body">{children}</div>
    </details>
  )
}
