import { isLoggableKind, type ArgoOperationResource } from '../../api/argo'
import { Button } from '../../components/ui/Button'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { Section } from '../../components/ui/Section'
import { Status } from '../../components/ui/Status'
import { isFailedResource, resourceResultMeta } from './operation-phases'

type Props = {
  title: string
  /** Names the table. */
  label: string
  resources: ArgoOperationResource[]
  onLogs: (resource: ArgoOperationResource) => void
}

function resourceKey(resource: ArgoOperationResource) {
  return [resource.group, resource.kind, resource.namespace, resource.name, resource.hookType]
    .filter(Boolean)
    .join('/')
}

function Result({ resource }: { resource: ArgoOperationResource }) {
  const meta = resourceResultMeta(resource)
  return (
    <Status
      domain="operation"
      status={resource.hookPhase || resource.status}
      tone={meta.tone}
      label={meta.label}
    />
  )
}

/**
 * What a sync did to each resource. A column that would say the same thing on
 * every row, or nothing at all, is left out: a shared namespace is said once.
 */
export function OperationResults({ title, label, resources, onLogs }: Props) {
  const namespaces = new Set(resources.map((resource) => resource.namespace || ''))
  const [only] = namespaces
  const uniform = namespaces.size === 1

  const logs = (row: ArgoOperationResource) =>
    isLoggableKind(row.kind) && (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`View logs for ${row.kind} ${row.name}`}
        onClick={() => onLogs(row)}
      >
        Logs
      </Button>
    )

  const columns: Column<ArgoOperationResource>[] = [
    { id: 'kind', header: 'Kind', className: 'cell-muted', cell: (row) => row.kind },
    {
      id: 'name',
      header: 'Name',
      rowHeader: true,
      minWidth: 180,
      cell: (row) => <span className="op-name">{row.name}</span>,
    },
  ]
  if (!uniform) {
    columns.push({
      id: 'namespace',
      header: 'Namespace',
      className: 'cell-muted',
      cell: (row) => row.namespace || 'Cluster-wide',
    })
  }
  columns.push({
    id: 'status',
    header: 'Result',
    minWidth: 110,
    cell: (row) => <Result resource={row} />,
  })
  if (resources.some((resource) => resource.hookType)) {
    columns.push({
      id: 'hook',
      header: 'Hook',
      className: 'cell-muted',
      cell: (row) => row.hookType || '',
    })
  }
  if (resources.some((resource) => resource.message)) {
    columns.push({
      id: 'message',
      header: 'Message',
      minWidth: 240,
      cell: (row) => <span className="op-message">{row.message}</span>,
    })
  }
  if (resources.some((resource) => isLoggableKind(resource.kind))) {
    columns.push({ id: 'actions', header: '', headerLabel: 'Actions', align: 'end', cell: logs })
  }

  return (
    <Section flush title={title} meta={uniform && only ? `in ${only}` : undefined}>
      <DataTable
        variant="flush"
        label={label}
        columns={columns}
        rows={resources}
        rowKey={resourceKey}
        rowTone={(row) => (isFailedResource(row) ? 'err' : undefined)}
        mobile={(row) => (
          <div className="op-mobile">
            <span className="cell-stack">
              <strong className="op-name">{row.name}</strong>
              <small>
                {row.kind}
                {row.hookType && `, ${row.hookType} hook`}
                {!uniform && row.namespace && `, ${row.namespace}`}
              </small>
            </span>
            <Result resource={row} />
            {logs(row)}
            {row.message && <p className="op-message">{row.message}</p>}
          </div>
        )}
      />
    </Section>
  )
}
