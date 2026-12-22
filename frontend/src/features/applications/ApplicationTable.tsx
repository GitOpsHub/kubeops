import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { CloudSource } from '../../api/inventory'
import { ChevronRightIcon, ExternalLinkIcon } from '../../components/icons'
import { SyncLink } from '../../components/SyncLink'
import { CopyButton } from '../../components/ui/CopyButton'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { Status } from '../../components/ui/Status'
import { Timestamp } from '../../components/ui/Timestamp'
import { rollupState } from '../../lib/status'
import {
  flattenTargets,
  type ApplicationGroup,
  type SortDirection,
  type SortKey,
  type TargetRow,
} from './application-groups'
import { groupTone } from './application-matrix'
import { NotReported } from './NotReported'
import { PlatformIds } from './PlatformIds'

type Props = {
  groups: ApplicationGroup[]
  sources: Map<string, CloudSource>
  sortKey: SortKey
  sortDirection: SortDirection
  onSort: (key: SortKey) => void
}

function targetsRowId(group: ApplicationGroup) {
  return `application-targets-${group.key}`
}

/** Which rows are open. One that pages or filters out of view does not stay armed to reopen. */
function useExpandedRows(groups: ApplicationGroup[]) {
  const [expanded, setExpanded] = useState<string[]>([])
  const visible = useMemo(() => groups.map((group) => group.key).join('\n'), [groups])

  useEffect(() => {
    const keys = new Set(visible.split('\n'))
    setExpanded((current) => {
      const next = current.filter((key) => keys.has(key))
      return next.length === current.length ? current : next
    })
  }, [visible])

  function toggle(key: string) {
    setExpanded((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    )
  }

  return { isExpanded: (key: string) => expanded.includes(key), toggle }
}

/**
 * The sortable table view. Each row expands into one flat table of its
 * deployment targets, ordered the way an operator promotes.
 */
export function ApplicationTable({ groups, sources, sortKey, sortDirection, onSort }: Props) {
  const { isExpanded, toggle } = useExpandedRows(groups)

  const expander = (group: ApplicationGroup) => {
    const open = isExpanded(group.key)
    return (
      <button
        type="button"
        className="row-expander"
        aria-expanded={open}
        aria-controls={open ? targetsRowId(group) : undefined}
        aria-label={`${open ? 'Hide' : 'Show'} deployment targets for ${group.name}`}
        onClick={() => toggle(group.key)}
      >
        <ChevronRightIcon />
      </button>
    )
  }
  const name = (group: ApplicationGroup) => (
    <Link className="name-link application-name" to={`/applications/${group.applicationId}`}>
      {group.name}
    </Link>
  )
  const syncLink = (group: ApplicationGroup) => {
    if (group.targets.length === 0) return <NotReported label="No targets" />
    // An offboarded target's resources are missing on purpose, not at fault.
    const live = group.targets.filter((target) => target.status !== 'offboarded')
    if (live.length === 0) return <NotReported label="Offboarded" />
    const rollup = rollupState(live)
    return <SyncLink sync={rollup.syncStatus} health={rollup.healthStatus} />
  }

  const columns: Column<ApplicationGroup>[] = [
    {
      id: 'expander',
      header: null,
      headerLabel: 'Expand row',
      className: 'col-expander',
      cell: expander,
    },
    { id: 'name', header: 'Application', sortable: true, minWidth: 180, cell: name },
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      cell: (group) => <Status domain="lifecycle" status={group.status} />,
    },
    { id: 'sync', header: 'Health and sync', cell: syncLink },
    {
      id: 'environments',
      header: 'Environments',
      cell: (group) => <span className="cell-muted">{group.environments.join(', ')}</span>,
    },
    {
      id: 'targets',
      header: 'Targets',
      sortable: true,
      align: 'end',
      cell: (group) => group.targets.length,
    },
    {
      id: 'platforms',
      header: 'Platforms',
      cell: (group) => <PlatformIds ids={group.platformIds} sources={sources} />,
    },
    {
      id: 'updated',
      header: 'Updated',
      className: 'cell-nowrap',
      cell: (group) => <Timestamp className="cell-muted" value={group.updatedAt} />,
    },
  ]

  return (
    <DataTable
      label="Applications"
      className="applications-table"
      variant="flush"
      columns={columns}
      rows={groups}
      rowKey={(group) => group.key}
      sort={{ column: sortKey, direction: sortDirection }}
      onSort={(column) => onSort(column as SortKey)}
      rowTone={groupTone}
      expandedRowId={targetsRowId}
      renderExpanded={(group) =>
        isExpanded(group.key) ? <DeploymentTargets group={group} /> : null
      }
      mobile={(group) => (
        <div className="application-row">
          {expander(group)}
          <div className="application-row-copy">
            <span className="application-row-line">
              {name(group)}
              <Status domain="lifecycle" status={group.status} />
            </span>
            <span className="application-row-line cell-muted">
              {syncLink(group)}
              <span className="application-row-scope">{group.environments.join(', ')}</span>
              <Timestamp value={group.updatedAt} />
            </span>
          </div>
        </div>
      )}
    />
  )
}

function ArgoLink({ row }: { row: TargetRow }) {
  if (!row.target) return null
  const { argoApplication, argoApplicationUrl, clusterName } = row.target
  if (!argoApplicationUrl) return <span className="mono subtle">{argoApplication}</span>
  return (
    <a
      className="argo-link"
      href={argoApplicationUrl}
      target="_blank"
      rel="noreferrer"
      title={argoApplication}
      aria-label={`Open ${clusterName} in Argo CD`}
    >
      Argo CD
      <ExternalLinkIcon aria-hidden="true" />
    </a>
  )
}

/** Nothing for a target that was offboarded: its resources are missing on purpose. */
function TargetSyncLink({ row }: { row: TargetRow }) {
  if (!row.target) return <NotReported />
  if (row.target.status === 'offboarded') return <NotReported label="Offboarded" />
  return <SyncLink sync={row.target.syncStatus} health={row.target.healthStatus} />
}

const targetColumns: Column<TargetRow>[] = [
  {
    id: 'cluster',
    header: 'Cluster',
    rowHeader: true,
    cell: (row) => row.target?.clusterName ?? <span className="cell-muted">No targets</span>,
  },
  { id: 'environment', header: 'Environment', cell: (row) => row.environment },
  { id: 'region', header: 'Region', cell: (row) => row.region || <NotReported /> },
  {
    id: 'namespace',
    header: 'Namespace',
    cell: (row) => <span className="mono">{row.namespace}</span>,
  },
  {
    id: 'status',
    header: 'Status',
    cell: (row) =>
      row.target ? <Status domain="lifecycle" status={row.target.status} /> : <NotReported />,
  },
  {
    id: 'sync',
    header: 'Health and sync',
    cell: (row) => <TargetSyncLink row={row} />,
  },
  { id: 'argo', header: 'Argo CD', cell: (row) => <ArgoLink row={row} /> },
]

function DeploymentTargets({ group }: { group: ApplicationGroup }) {
  return (
    <div className="application-targets">
      <DataTable
        label={`Deployment targets for ${group.name}`}
        columns={targetColumns}
        rows={flattenTargets(group.records)}
        rowKey={(row) => row.key}
        mobile={(row) => (
          <div className="target-line">
            <span className="application-row-line">
              <strong>{row.target?.clusterName ?? 'No targets'}</strong>
              <ArgoLink row={row} />
            </span>
            <span className="application-row-line cell-muted">
              {row.target && <TargetSyncLink row={row} />}
              <span className="application-row-scope">
                {row.environment}, {row.region}
              </span>
            </span>
            <span className="mono cell-muted">{row.namespace}</span>
          </div>
        )}
      />
      <p className="application-targets-foot">
        <span>
          ID <code>{group.applicationId}</code>
        </span>
        <CopyButton value={group.applicationId} label="application ID" />
        <Link to={`/applications/${group.applicationId}`}>Open application</Link>
      </p>
    </div>
  )
}
