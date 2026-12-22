import { useMediaQuery } from '../../hooks/useMediaQuery'
import { maxWidth } from '../../lib/breakpoints'
import { plural } from '../../lib/format'
import { Section } from '../../components/ui/Section'
import { plannedCount, type PlannedResource, type PlanNode } from './onboarding-plan'

function PlanTree({ nodes, label }: { nodes: PlanNode[]; label?: string }) {
  return (
    <ul className="plan-tree" aria-label={label}>
      {nodes.map((node) => (
        <li key={node.id}>
          <div className="plan-node">
            <span className="plan-label">
              {node.label}
              {node.name !== null && node.note && (
                <span className="plan-note">, {node.note.toLowerCase()}</span>
              )}
            </span>
            {node.name === null ? (
              <span className="plan-waiting">
                <span className="plan-dash" aria-hidden="true" />
                {node.waiting}
              </span>
            ) : (
              node.name && (
                <span className="plan-name mono">
                  {node.href ? (
                    <a href={node.href} target="_blank" rel="noreferrer">
                      {node.name}
                    </a>
                  ) : (
                    node.name
                  )}
                </span>
              )
            )}
          </div>
          {node.children && <PlanTree nodes={node.children} />}
        </li>
      ))}
    </ul>
  )
}

type Props = {
  nodes: PlanNode[]
  /** Null until the name is valid and the chart defaults have loaded. */
  resources: PlannedResource[] | null
  clusterCount: number
}

/**
 * What onboarding will make, filling in beside the form as it is answered. On
 * a phone it folds down to its count so the form stays in reach.
 */
export function ReleasePlan({ nodes, resources, clusterCount }: Props) {
  const isPhone = useMediaQuery(maxWidth('sm'))
  const count = resources
    ? `Creates ${plural(plannedCount(resources, clusterCount), 'resource')}`
    : ''

  if (isPhone) {
    return (
      <details className="plan-fold">
        <summary>{count || 'What this will create'}</summary>
        <PlanTree nodes={nodes} label="Release plan" />
      </details>
    )
  }
  return (
    <Section title="Release plan" meta={count} className="plan">
      <PlanTree nodes={nodes} label="Release plan" />
    </Section>
  )
}
