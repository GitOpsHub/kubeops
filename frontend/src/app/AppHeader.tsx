import { Link, useLocation } from 'react-router-dom'
import type { SyncRun } from '../api/inventory'
import { ChevronRightIcon, MenuIcon, SearchIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { Kbd } from '../components/ui/Kbd'
import { modifierKeyLabel } from '../hooks/useHotkey'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { maxWidth } from '../lib/breakpoints'
import { breadcrumbsFor } from './navigation'
import { SyncStatusMenu } from './SyncStatusMenu'
import { ThemeMenu } from './ThemeMenu'

type Props = {
  applicationName?: string
  runs: SyncRun[]
  runsLoading: boolean
  syncing: boolean
  syncIntervalMs: number
  syncUnavailable: boolean
  onOpenNavigation: () => void
  onOpenCommandPalette: () => void
}

export function AppHeader({
  applicationName,
  runs,
  runsLoading,
  syncing,
  syncIntervalMs,
  syncUnavailable,
  onOpenNavigation,
  onOpenCommandPalette,
}: Props) {
  const { pathname } = useLocation()
  const isPhone = useMediaQuery(maxWidth('sm'))
  const crumbs = breadcrumbsFor(pathname, applicationName)

  return (
    <header className="app-header">
      <Button
        variant="ghost"
        iconOnly
        className="app-header-menu"
        aria-label="Open navigation"
        onClick={onOpenNavigation}
      >
        <MenuIcon />
      </Button>

      {isPhone ? (
        <span className="app-header-page truncate">{crumbs[crumbs.length - 1].label}</span>
      ) : (
        // At the top level the sidebar and the h1 already say where this is.
        crumbs.length > 1 && (
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <ol>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1
                return (
                  <li key={`${crumb.label}-${index}`}>
                    {index > 0 && <ChevronRightIcon className="breadcrumb-separator" />}
                    {crumb.to && !last ? (
                      <Link className="truncate" to={crumb.to}>
                        {crumb.label}
                      </Link>
                    ) : (
                      <span aria-current={last ? 'page' : undefined} className="truncate">
                        {crumb.label}
                      </span>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>
        )
      )}

      <button
        type="button"
        className="command-trigger"
        onClick={onOpenCommandPalette}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
      >
        <SearchIcon className="command-trigger-icon" />
        <span className="command-trigger-label">Find an application, cluster or action</span>
        <span className="command-trigger-keys" aria-hidden="true">
          <Kbd>{modifierKeyLabel()}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className="app-header-actions">
        <SyncStatusMenu
          runs={runs}
          loading={runsLoading}
          unavailable={syncUnavailable}
          syncing={syncing}
          syncIntervalMs={syncIntervalMs}
        />
        <ThemeMenu />
      </div>
    </header>
  )
}
