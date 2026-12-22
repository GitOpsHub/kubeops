import { useState } from 'react'
import { isLoggableKind } from '../../api/argo'
import type { ResourceNode } from '../../api/onboarding'
import { MoreIcon } from '../../components/icons'
import { Button } from '../../components/ui/Button'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { Status } from '../../components/ui/Status'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { maxWidth } from '../../lib/breakpoints'
import { age } from '../../lib/format'
import { sortResources, type SortColumn, type SortDirection } from '../../lib/resource-graph'
import { statusMeta } from '../../lib/status'
import { ResourceMenu, type ResourceActions } from './ResourceMenu'
import { compareResourceTrouble, isDrifted, isUnhealthy, troubleReason } from './resource-trouble'
import './resources.css'

type Props = {
  nodes: ResourceNode[]
  actions: ResourceActions
}

function Health({ node }: { node: ResourceNode }) {
  if (!node.healthStatus || node.healthStatus === 'Unknown') {
    return <span className="subtle">Not reported</span>
  }
  return <Status domain="health" status={node.healthStatus} />
}

/** Argo CD gave no reason, so the health column already says it all. */
function repeatsHealth(node: ResourceNode) {
  return troubleReason(node) === statusMeta('health', node.healthStatus).label
}

/**
 * The flat view of the same resources: finding one pod among ninety. It opens
 * with trouble first, until a column is chosen to sort by.
 */
export function ResourceTable({ nodes, actions }: Props) {
  const [sort, setSort] = useState<{ column: SortColumn; direction: SortDirection } | null>(null)
  const sorted = sort
    ? sortResources(nodes, sort.column, sort.direction)
    : [...nodes].sort(compareResourceTrouble)
  const uniform = new Set(nodes.map((node) => node.namespace)).size <= 1
  // What identifies a resource moves under its name as the width runs out, so
  // the row's actions stay in view instead of scrolling away.
  const kindBelow = useMediaQuery(maxWidth('md'))
  const namespaceBelow = useMediaQuery(maxWidth('lg')) && !uniform
  const below = (node: ResourceNode) =>
    [kindBelow && node.kind, namespaceBelow && (node.namespace || 'Cluster-wide')]
      .filter(Boolean)
      .join(', ')

  function toggleSort(next: string) {
    setSort((current) => ({
      column: next as SortColumn,
      direction: current?.column === next && current.direction === 'asc' ? 'desc' : 'asc',
    }))
  }

  const name = (node: ResourceNode) => (
    <button
      type="button"
      className="resource-name"
      title={node.name}
      aria-label={`${node.kind} ${node.name}`}
      onClick={(event) => {
        event.stopPropagation()
        actions.onManifest(node)
      }}
    >
      {node.name}
    </button>
  )
  const rowActions = (node: ResourceNode) => (
    // The row opens the manifest, so a click here must not also reach it.
    <span className="resource-row-actions" onClick={(event) => event.stopPropagation()}>
      {isLoggableKind(node.kind) && (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Logs for ${node.kind} ${node.name}`}
          onClick={() => actions.onLogs(node)}
        >
          Logs
        </Button>
      )}
      <ResourceMenu
        node={node}
        actions={actions}
        withLogs={false}
        trigger={
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            aria-label={`Actions for ${node.kind} ${node.name}`}
          >
            <MoreIcon />
          </Button>
        }
      />
    </span>
  )

  const columns: Column<ResourceNode>[] = [
    ...(kindBelow
      ? []
      : [
          {
            id: 'kind',
            header: 'Kind',
            sortable: true,
            className: 'cell-muted',
            cell: (node: ResourceNode) => node.kind,
          },
        ]),
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      rowHeader: true,
      minWidth: 200,
      cell: (node) => (
        <span className="cell-stack">
          {name(node)}
          {below(node) && <small>{below(node)}</small>}
          {isUnhealthy(node) && !repeatsHealth(node) && (
            <small className="resource-reason">{troubleReason(node)}</small>
          )}
        </span>
      ),
    },
    ...(uniform || namespaceBelow
      ? []
      : [
          {
            id: 'namespace',
            header: 'Namespace',
            sortable: true,
            className: 'cell-muted',
            cell: (node: ResourceNode) => node.namespace || 'Cluster-wide',
          },
        ]),
    {
      id: 'healthStatus',
      header: 'Health',
      sortable: true,
      cell: (node) => <Health node={node} />,
    },
    {
      id: 'syncStatus',
      header: 'Sync',
      sortable: true,
      cell: (node) =>
        node.syncStatus ? (
          <Status domain="sync" status={node.syncStatus} />
        ) : (
          // Pods and other owned objects are not in Git, so not compared with it.
          <span className="subtle">Not tracked</span>
        ),
    },
    {
      id: 'createdAt',
      header: 'Age',
      sortable: true,
      align: 'end',
      className: 'cell-muted',
      cell: (node) => age(node.createdAt),
    },
    {
      id: 'actions',
      header: '',
      headerLabel: 'Row actions',
      align: 'end',
      cell: rowActions,
    },
  ]

  return (
    <DataTable
      variant="flush"
      className="resource-table"
      label="Kubernetes resources"
      columns={columns}
      rows={sorted}
      rowKey={(node) => node.uid}
      sort={sort ?? { column: '', direction: 'asc' }}
      onSort={toggleSort}
      onRowClick={actions.onManifest}
      focusableRows={false}
      rowTone={(node) => (isUnhealthy(node) ? 'err' : isDrifted(node) ? 'warn' : undefined)}
      mobile={(node) => (
        <div className="resource-mobile">
          <span className="cell-stack">
            {name(node)}
            <small>
              {node.kind}
              {!uniform && node.namespace && `, ${node.namespace}`}, {age(node.createdAt)} old
            </small>
            <span className="resource-mobile-state">
              {node.healthStatus && node.healthStatus !== 'Unknown' && (
                <Status
                  domain="health"
                  status={node.healthStatus}
                  label={troubleReason(node) || undefined}
                />
              )}
              {isDrifted(node) && <Status domain="sync" status={node.syncStatus} />}
            </span>
          </span>
          {rowActions(node)}
        </div>
      )}
    />
  )
}
