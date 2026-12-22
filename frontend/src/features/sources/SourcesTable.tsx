import { Link } from 'react-router-dom'
import type { SyncRun } from '../../api/inventory'
import { ProviderLogo } from '../../components/BrandIcons'
import { SyncIcon } from '../../components/icons'
import { Button } from '../../components/ui/Button'
import { CopyButton } from '../../components/ui/CopyButton'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { ErrorText } from '../../components/ui/ErrorText'
import { Status } from '../../components/ui/Status'
import { StatusMark } from '../../components/ui/StatusMark'
import { useNow } from '../../hooks/useNow'
import { isRunInFlight } from '../../lib/app-shell'
import { plural } from '../../lib/format'
import { providerLabels, providerNames } from '../../lib/providers'
import { RunHistory } from './RunHistory'
import {
  lastSyncLabel,
  regionNames,
  sourceError,
  standingMeta,
  type RankedSource,
} from './source-standing'

type Props = {
  sources: RankedSource[]
  /** Each source's runs, newest first. */
  history: Map<string, SyncRun[]>
  /** How many runs the strips show. */
  slots: number
  selectedId: string
  syncing: Set<string>
  onSync: (source: RankedSource['source']) => void
  /** The reader asked for one source's runs. */
  onSelect: () => void
}

/** Every source, worst standing first, with why it is failing under its row. */
export function SourcesTable({
  sources,
  history,
  slots,
  selectedId,
  syncing,
  onSync,
  onSelect,
}: Props) {
  const now = useNow()
  const runsOf = (row: RankedSource) => history.get(row.source.id) ?? []

  const name = ({ source, standing }: RankedSource) => (
    // The id is what a link to `?source=` scrolls to.
    <span className="source-name" id={`source-${source.id}`}>
      <StatusMark tone={standingMeta[standing].tone} label={standingMeta[standing].word} />
      <Link
        className="name-link"
        to={{ search: `?${new URLSearchParams({ source: source.id })}` }}
        replace
        aria-current={selectedId === source.id ? 'true' : undefined}
        onClick={onSelect}
      >
        {source.name}
      </Link>
    </span>
  )

  const scope = ({ source }: RankedSource) => (
    <span className="source-scope">
      <ProviderLogo provider={source.provider} className="source-logo" />
      <span title={providerNames[source.provider]}>{providerLabels[source.provider]}</span>
      <span className="mono truncate" title={source.scopeId}>
        {source.scopeId}
      </span>
      <CopyButton value={source.scopeId} label={`${source.name} scope ID`} />
    </span>
  )

  const lastSync = (row: RankedSource) => {
    const { source, standing } = row
    const { tone, word } = standingMeta[standing]
    const newest = runsOf(row)[0] ?? null
    return (
      <span className="source-last-sync">
        <span className="source-age" data-tone={tone}>
          {standing === 'disabled' ? word : lastSyncLabel(source, now)}
        </span>
        {isRunInFlight(newest) && (
          <Status domain="run" status={newest?.status} label="Syncing now" />
        )}
      </span>
    )
  }

  const syncButton = ({ source }: RankedSource) =>
    source.enabled && (
      <Button
        size="sm"
        icon={<SyncIcon aria-hidden="true" />}
        onClick={() => onSync(source)}
        disabled={syncing.has(source.id)}
        loading={syncing.has(source.id)}
      >
        {syncing.has(source.id) ? 'Syncing…' : 'Sync now'}
      </Button>
    )

  const strip = (row: RankedSource) => (
    <RunHistory runs={runsOf(row)} slots={slots} label={`Recent runs for ${row.source.name}`} />
  )

  const columns: Column<RankedSource>[] = [
    {
      id: 'name',
      header: 'Name',
      minWidth: 200,
      cell: (row) => (
        <span className="source-identity">
          {name(row)}
          {scope(row)}
        </span>
      ),
    },
    {
      id: 'regions',
      header: 'Regions',
      className: 'source-regions-column',
      cell: ({ source }) => (
        <span className="source-regions">
          {regionNames(source.regions).map((region, index, all) => (
            <span key={region}>
              {region}
              {index < all.length - 1 && ','}
            </span>
          ))}
        </span>
      ),
    },
    {
      id: 'clusters',
      header: 'Clusters',
      align: 'end',
      cell: ({ source }) => source.clusterCount,
    },
    { id: 'history', header: `Last ${slots} runs`, cell: strip },
    { id: 'last-sync', header: 'Last sync', cell: lastSync },
    { id: 'actions', header: '', headerLabel: 'Actions', align: 'end', cell: syncButton },
  ]

  return (
    <DataTable
      variant="flush"
      className="sources-table"
      label="Cloud sources"
      columns={columns}
      rows={sources}
      rowKey={({ source }) => source.id}
      rowTone={({ standing }) => standingMeta[standing].tone}
      rowClassName={({ source }) =>
        [selectedId === source.id && 'is-selected', !source.enabled && 'is-disabled']
          .filter(Boolean)
          .join(' ')
      }
      renderExpanded={(row) => {
        const error = sourceError(row.source, runsOf(row)[0])
        return error ? <ErrorText message={error} lines={1} /> : null
      }}
      mobile={(row) => (
        <div className="source-block">
          <div className="source-block-head">
            {name(row)}
            {lastSync(row)}
          </div>
          {scope(row)}
          <div className="source-block-head">
            {strip(row)}
            <span className="cell-muted">{plural(row.source.clusterCount, 'cluster')}</span>
          </div>
          {syncButton(row)}
        </div>
      )}
    />
  )
}
