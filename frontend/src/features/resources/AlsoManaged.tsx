import type { ResourceNode } from '../../api/onboarding'
import { MoreIcon } from '../../components/icons'
import { Button } from '../../components/ui/Button'
import { Section } from '../../components/ui/Section'
import { Status } from '../../components/ui/Status'
import { ResourceMenu, type ResourceActions } from './ResourceMenu'
import { isDrifted, isUnhealthy } from './resource-trouble'

/** Configuration nothing in the tree points at, one line each, trouble first. */
export function AlsoManaged({
  nodes,
  actions,
}: {
  nodes: ResourceNode[]
  actions: ResourceActions
}) {
  if (nodes.length === 0) return null
  return (
    <Section flush title="Also managed" meta={`${nodes.length}`} className="also-managed">
      <ul aria-label="Also managed">
        {nodes.map((node) => (
          <li key={node.uid}>
            <span className="also-managed-kind">{node.kind}</span>
            <button
              type="button"
              className="resource-name"
              title={node.name}
              aria-label={`${node.kind} ${node.name}`}
              onClick={() => actions.onManifest(node)}
            >
              {node.name}
            </button>
            <span className="also-managed-state">
              {isUnhealthy(node) && <Status domain="health" status={node.healthStatus} />}
              {isDrifted(node) && <Status domain="sync" status={node.syncStatus} />}
            </span>
            <ResourceMenu
              node={node}
              actions={actions}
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
          </li>
        ))}
      </ul>
    </Section>
  )
}
