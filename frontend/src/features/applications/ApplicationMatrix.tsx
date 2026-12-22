import { Link } from 'react-router-dom'
import { SyncLink } from '../../components/SyncLink'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { StatusMark } from '../../components/ui/StatusMark'
import type { ApplicationGroup } from './application-groups'
import { groupTone, matrixCells, type MatrixCell, type MatrixRelease } from './application-matrix'
import { NotReported } from './NotReported'

type Props = {
  groups: ApplicationGroup[]
  /** Every environment in the data, in promotion order. */
  environments: string[]
}

type Row = { group: ApplicationGroup; cells: MatrixCell[] }

function NameLink({ group }: { group: ApplicationGroup }) {
  return (
    <Link className="name-link application-name" to={`/applications/${group.applicationId}`}>
      {group.name}
    </Link>
  )
}

function ReleaseLink({
  release,
  showEnvironment = false,
}: {
  release: MatrixRelease
  showEnvironment?: boolean
}) {
  return (
    <Link
      className="release-link"
      to={`/applications/${release.id}`}
      aria-label={release.label}
      title={release.detail}
    >
      {showEnvironment && <span className="release-environment">{release.environment}</span>}
      <span className={release.differsFrom ? 'release-tag is-ahead' : 'release-tag'}>
        {release.tag || '–'}
      </span>
      <SyncLink sync={release.sync} health={release.health} words="none" />
      {release.reason && (
        <span className="release-reason" data-tone={release.tone}>
          {release.failed && <StatusMark tone="err" size={10} />}
          {release.reason}
        </span>
      )}
      {release.region && <span className="release-region">{release.region}</span>}
    </Link>
  )
}

/**
 * Which version is where: a row per application, a column per environment.
 * A healthy release is a tag and a quiet glyph; only trouble gets words. On a
 * phone each application is followed by its environments, one per line.
 */
export function ApplicationMatrix({ groups, environments }: Props) {
  const rows: Row[] = groups.map((group) => ({ group, cells: matrixCells(group, environments) }))

  const columns: Column<Row>[] = [
    {
      id: 'name',
      header: 'Application',
      className: 'matrix-name',
      cell: ({ group }) => <NameLink group={group} />,
    },
    ...environments.map((environment, index): Column<Row> => ({
      id: `environment-${environment}`,
      header: environment,
      className: 'matrix-cell',
      minWidth: 120,
      cell: ({ cells }) =>
        cells[index].releases.length === 0 ? (
          <NotReported label="Not deployed" />
        ) : (
          cells[index].releases.map((release) => <ReleaseLink key={release.id} release={release} />)
        ),
    })),
  ]

  return (
    <DataTable
      label="Applications by environment"
      className="application-matrix"
      variant="flush"
      columns={columns}
      rows={rows}
      rowKey={({ group }) => group.key}
      rowTone={({ group }) => groupTone(group)}
      mobile={({ group, cells }) => (
        <>
          <NameLink group={group} />
          {cells.flatMap((cell) =>
            cell.releases.map((release) => (
              <ReleaseLink key={release.id} release={release} showEnvironment />
            )),
          )}
        </>
      )}
    />
  )
}
