import { Link, useLocation } from 'react-router-dom'
import { KubernetesLogo } from '../components/BrandIcons'
import { CollapseSidebarIcon, ExpandSidebarIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { Tooltip } from '../components/ui/Tooltip'
import { navItems } from './navigation'

type Props = {
  collapsed: boolean
  onToggleCollapsed?: () => void
  onNavigate?: () => void
}

/**
 * Brand and primary navigation. Rendered as the persistent rail on wide
 * screens and inside the mobile drawer, so both share one definition of where
 * things are.
 */
export function SidebarContent({ collapsed, onToggleCollapsed, onNavigate }: Props) {
  const { pathname } = useLocation()

  return (
    <>
      <div className="sidebar-brand">
        <Tooltip content="KubeOps" side="right" disabled={!collapsed}>
          <Link to="/" aria-label="KubeOps home" onClick={onNavigate}>
            <KubernetesLogo className="sidebar-logo" />
            <span className="sidebar-label sidebar-brand-name">KubeOps</span>
          </Link>
        </Tooltip>
      </div>

      <nav className="sidebar-nav" aria-label="Primary">
        <ul>
          {navItems.map((item) => {
            const active = item.isActive(pathname)
            const Icon = item.icon
            return (
              <li key={item.to}>
                {/* The label stays in the DOM when collapsed, visually hidden,
                    so the link keeps its accessible name. */}
                <Tooltip content={item.label} side="right" disabled={!collapsed}>
                  <Link
                    to={item.to}
                    className={active ? 'nav-link is-active' : 'nav-link'}
                    aria-current={active ? 'page' : undefined}
                    onClick={onNavigate}
                  >
                    <Icon className="nav-icon" />
                    <span className="sidebar-label">{item.label}</span>
                  </Link>
                </Tooltip>
              </li>
            )
          })}
        </ul>
      </nav>

      {onToggleCollapsed && (
        <div className="sidebar-footer">
          <Tooltip content="Expand sidebar" side="right" disabled={!collapsed}>
            <Button
              variant="ghost"
              iconOnly
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              title={collapsed ? undefined : 'Collapse sidebar'}
              onClick={onToggleCollapsed}
            >
              {collapsed ? <ExpandSidebarIcon /> : <CollapseSidebarIcon />}
            </Button>
          </Tooltip>
        </div>
      )}
    </>
  )
}
