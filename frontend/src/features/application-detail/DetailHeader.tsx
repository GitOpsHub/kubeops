import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { ArgoAppStatus } from '../../api/argo'
import type { ApplicationOnboarding } from '../../api/onboarding'
import { MoreIcon } from '../../components/icons'
import { Button } from '../../components/ui/Button'
import { buttonClass } from '../../components/ui/button-class'
import { CopyButton } from '../../components/ui/CopyButton'
import { Menu, MenuItem, MenuSeparator } from '../../components/ui/Menu'
import { Segments } from '../../components/ui/Segments'
import { Status } from '../../components/ui/Status'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { maxWidth } from '../../lib/breakpoints'
import { imageTag, plural } from '../../lib/format'
import { statusWord } from '../../lib/status'
import { ElapsedTime } from '../argo/ElapsedTime'
import {
  driftedShare,
  releaseOptions,
  releaseSyncStatus,
  runningTargets,
  type ApplicationEndpoint,
} from './application-detail'
import { EndpointsMenu } from './EndpointsMenu'

export type DetailAction = 'sync' | 'scale' | 'offboard' | null

type Props = {
  record: ApplicationOnboarding
  /** Every release of this application, this one included. */
  releases: ApplicationOnboarding[]
  statuses: Record<string, ArgoAppStatus | undefined>
  endpoints: ApplicationEndpoint[]
  action: DetailAction
  /** When the page was last refreshed. */
  refresh: ReactNode
  onRelease: (id: string) => void
  onManifests: () => void
  onSync: () => void
  onScale: () => void
  onOffboard: () => void
  /** Opens the Sync tab on a target. */
  onOpenSync: (targetId: string) => void
}

/** Which release this is and what can be done to it, then how it stands. */
export function DetailHeader({
  record,
  releases,
  statuses,
  endpoints,
  action,
  refresh,
  onRelease,
  onManifests,
  onSync,
  onScale,
  onOffboard,
  onOpenSync,
}: Props) {
  const isPhone = useMediaQuery(maxWidth('sm'))
  const sync = releaseSyncStatus(record.targets)
  const share = driftedShare(record.targets)
  const running = runningTargets(record.targets, statuses)
  const noTargets = record.targets.length === 0
  const offboarded = record.status === 'offboarded'
  const scaleDisabled = action !== null || noTargets || offboarded
  const tag = imageTag(record.image)

  return (
    <header className="detail-header">
      <div className="detail-identity">
        <h1 id="application-heading">{record.name}</h1>
        {releases.length > 1 ? (
          <Segments
            label="Release"
            size="sm"
            options={releaseOptions(releases)}
            value={record.id}
            onChange={onRelease}
          />
        ) : (
          <span className="detail-scope">
            {record.environment} {record.region}
          </span>
        )}
      </div>

      <div className="detail-actions" aria-label="Application actions" role="group">
        {!isPhone && (
          <>
            <Button disabled={noTargets} onClick={onManifests}>
              Manifests
            </Button>
            <Button disabled={scaleDisabled} onClick={onScale}>
              Scale
            </Button>
          </>
        )}
        {/* Offboard stays out of the row, as in Argo CD: an irreversible
            action should not sit one mis-click from Sync. */}
        <Menu
          trigger={
            <Button iconOnly aria-label="More application actions">
              <MoreIcon />
            </Button>
          }
        >
          {isPhone && (
            <>
              <MenuItem disabled={noTargets} onSelect={onManifests}>
                Manifests
              </MenuItem>
              <MenuItem disabled={scaleDisabled} onSelect={onScale}>
                Scale
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuItem danger disabled={scaleDisabled} onSelect={onOffboard}>
            Offboard
          </MenuItem>
        </Menu>
        {/* The API refuses to sync an offboarded release; it is onboarded anew. */}
        {offboarded ? (
          <Link className={`${buttonClass('primary')} detail-sync`} to="/applications/new">
            Onboard again
          </Link>
        ) : (
          <Button
            variant="primary"
            className="detail-sync"
            disabled={action !== null || noTargets}
            loading={action === 'sync'}
            onClick={onSync}
          >
            {action === 'sync'
              ? 'Starting sync…'
              : `Sync ${plural(record.targets.length, 'target')}`}
          </Button>
        )}
      </div>

      <div className="detail-standing">
        <span className="detail-image">
          {tag ? (
            <span className="mono" title={record.image}>
              {tag}
            </span>
          ) : (
            <span className="subtle">{record.image ? 'Untagged image' : 'Image not reported'}</span>
          )}
          {record.image && <CopyButton value={record.image} label="image reference" />}
        </span>
        <span role="img" aria-label={`Application status: ${record.status}`}>
          <Status domain="lifecycle" status={record.status} />
        </span>
        {/* Apart from the lifecycle: a degraded release can still be synced. */}
        {!offboarded && (
          <span role="img" aria-label={`Application sync: ${sync}${share}`}>
            <Status domain="sync" status={sync} label={`${statusWord('sync', sync)}${share}`} />
          </span>
        )}
        {running.length > 0 && (
          <button
            type="button"
            className="detail-running"
            onClick={() => onOpenSync(running[0].id)}
          >
            <Status
              domain="operation"
              status="Running"
              label={`Syncing ${running.length === 1 ? running[0].clusterName : plural(running.length, 'target')}`}
            />
            <ElapsedTime
              startedAt={statuses[running[0].id]?.operation?.startedAt ?? null}
              running
            />
          </button>
        )}
        <span className="detail-end">
          <EndpointsMenu endpoints={endpoints} />
          {refresh}
        </span>
      </div>
    </header>
  )
}
