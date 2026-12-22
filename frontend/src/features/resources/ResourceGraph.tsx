import { useId, useState, type ReactNode } from 'react'
import type { ResourceNode } from '../../api/onboarding'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { StatusMark } from '../../components/ui/StatusMark'
import { age, middleTruncate, plural } from '../../lib/format'
import {
  cardHeight,
  cardWidth,
  edgePath,
  emptyResourceFilters,
  filterResources,
  layoutResourceGraph,
  matchesResourceSearch,
  ownerFirstOrder,
  type PositionedNode,
  type ResourceFilters,
} from '../../lib/resource-graph'
import { statusMeta, statusWord } from '../../lib/status'
import { AlsoManaged } from './AlsoManaged'
import { groupResources, isGroupUid, splitConnected, troublePath } from './group-resources'
import { ResourceMenu, type ResourceActions } from './ResourceMenu'
import { ResourceToolbar } from './ResourceToolbar'
import { isDrifted, isUnhealthy, troubleReason } from './resource-trouble'
import { useHealthFlash } from './useHealthFlash'
import { canvasMaxHeight, maxZoom, minZoom, usePanZoom, zoomStep } from './usePanZoom'
import './resource-graph.css'

type Props = {
  nodes: ResourceNode[]
  filters: ResourceFilters
  onFilters: (filters: ResourceFilters) => void
  selectedUid?: string
  actions: ResourceActions
  label: string
  /** A sync is running: edges carry a flowing dash until it finishes. */
  operationRunning?: boolean
  /** Controls shared with the list, at the toolbar's right end. */
  end?: ReactNode
}

/* What fits beside the mark at the card's fixed width; the CSS ellipsis stays
   as a backstop. */
const cardNameChars = 22

function CardContent({ node }: { node: PositionedNode }) {
  const health = node.healthStatus && node.healthStatus !== 'Unknown' ? node.healthStatus : ''
  const meta = statusMeta('health', health)
  const drifted = !node.virtual && isDrifted(node)
  const trouble = node.virtual ? '' : troubleReason(node)
  // What is wrong comes first, in Argo CD's words or else the health's own;
  // the drift follows where it fits. The tooltip has all of it.
  const cause = trouble.split(', ')[0]
  const ports = node.info?.find((item) => item.name === 'Ports')?.value
  const group = isGroupUid(node.uid)
  return (
    <>
      <span className="graph-card-mark">
        {health && !group && (
          <StatusMark
            tone={meta.tone}
            inFlight={meta.inFlight}
            label={`Health: ${statusWord('health', health)}`}
          />
        )}
        {group && health && <StatusMark tone={meta.tone} />}
      </span>
      <span className="graph-card-copy">
        <span className="graph-card-kind">
          {node.kind}
          {(cause || drifted) && (
            <span
              className="graph-card-notes"
              title={[trouble, drifted ? 'out of sync' : ''].filter(Boolean).join(', ')}
            >
              {cause && <strong data-tone={isUnhealthy(node) ? 'err' : 'info'}>{cause}</strong>}
              {drifted && <strong data-tone="warn">Out of sync</strong>}
            </span>
          )}
          {!cause && !drifted && !group && (
            <span className="graph-card-age">
              {node.virtual ? ports || 'External' : age(node.createdAt)}
            </span>
          )}
        </span>
        <span className="graph-card-name" title={node.name}>
          {middleTruncate(node.name, cardNameChars)}
        </span>
      </span>
    </>
  )
}

/**
 * A Kubernetes topology showing real owner references plus a concise
 * load-balancer-to-Service-to-workload traffic path, in left-to-right tiers.
 * Only what is connected is drawn; the rest is listed underneath. Cards are
 * ordinary buttons, so the canvas is keyboard navigable and not a black box to
 * assistive technology.
 */
export function ResourceGraph({
  nodes,
  filters,
  onFilters,
  selectedUid,
  actions,
  label,
  operationRunning = false,
  end,
}: Props) {
  const markerPrefix = useId().replace(/:/g, '')
  const descriptionId = `${markerPrefix}-controls`
  const changed = useHealthFlash(nodes)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())

  const shown = filterResources(nodes, filters)
  const { drawn, listed } = splitConnected(shown)
  const grouped = groupResources(drawn, nodes, expanded)
  const layout = layoutResourceGraph(grouped.nodes)
  const ordered = ownerFirstOrder(layout.nodes)
  const searching = filters.search.trim() !== ''
  // A group matches when any resource folded into it does.
  const matchesSearch = (node: ResourceNode) =>
    (grouped.groups.get(node.uid)?.members ?? [node]).some((member) =>
      matchesResourceSearch(member, filters.search),
    )
  const matches = new Set(layout.nodes.filter(matchesSearch).map((node) => node.uid))
  const matchCount = shown.filter((node) => matchesResourceSearch(node, filters.search)).length

  const unhealthy = ordered.filter((node) => !node.virtual && isUnhealthy(node))
  const path = troublePath(
    unhealthy.map((node) => node.uid),
    layout.edges,
  )

  // The search only dims, so it must not refit and lose the reader's place.
  const fitKey = JSON.stringify({ ...filters, search: '' })
  const { zoom, panning, scrollRef, sizerRef, zoomBy, resetFit, canvasHandlers } = usePanZoom({
    contentWidth: layout.width,
    contentHeight: layout.height,
    fitKey,
    start: unhealthy[0],
  })

  const summary = searching
    ? `${matchCount} of ${plural(nodes.length, 'resource')} ${matchCount === 1 ? 'matches' : 'match'}`
    : shown.length < nodes.length
      ? `${shown.length} of ${plural(nodes.length, 'resource')}`
      : plural(nodes.length, 'resource')

  const zoomControls = drawn.length > 0 && (
    <div className="graph-zoom" role="group" aria-label="Zoom">
      <Button
        size="sm"
        variant="ghost"
        iconOnly
        aria-label="Zoom out"
        title="Zoom out (−)"
        disabled={zoom <= minZoom}
        onClick={() => zoomBy(-zoomStep)}
      >
        −
      </Button>
      <span className="graph-zoom-value num">{Math.round(zoom * 100)}%</span>
      <Button
        size="sm"
        variant="ghost"
        iconOnly
        aria-label="Zoom in"
        title="Zoom in (+)"
        disabled={zoom >= maxZoom}
        onClick={() => zoomBy(zoomStep)}
      >
        +
      </Button>
      <Button size="sm" variant="ghost" title="Fit the graph (0)" onClick={resetFit}>
        Fit
      </Button>
    </div>
  )

  return (
    <div className="graph-shell">
      <ResourceToolbar
        nodes={nodes}
        filters={filters}
        onChange={onFilters}
        summary={summary}
        end={
          <>
            {expanded.size > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setExpanded(new Set())}>
                Regroup
              </Button>
            )}
            {zoomControls}
            {end}
          </>
        }
      />

      {shown.length === 0 && (
        <EmptyState
          compact
          title="No resources match these filters"
          description="Every resource on this cluster is hidden by the kind or status filter."
          action={<Button onClick={() => onFilters(emptyResourceFilters)}>Clear filters</Button>}
        />
      )}

      {drawn.length > 0 && (
        <>
          <p className="sr-only" id={descriptionId}>
            Drag the background to pan. Press plus or minus to zoom and zero to fit the graph. Hold
            Control or Command and scroll to zoom with the pointer.
          </p>
          <div
            className={`graph-scroll${panning ? ' is-panning' : ''}`}
            ref={scrollRef}
            style={{ maxHeight: canvasMaxHeight }}
            role="group"
            aria-label="Resource graph canvas"
            aria-describedby={descriptionId}
            tabIndex={0}
            {...canvasHandlers}
          >
            {/* The transform does not affect layout size, so the scroll area is
                sized separately or zooming in would clip instead of scroll. */}
            <div
              className="graph-sizer"
              ref={sizerRef}
              style={{ width: layout.width * zoom, height: layout.height * zoom }}
            >
              <div
                className="graph-canvas"
                style={{
                  width: layout.width,
                  height: layout.height,
                  transform: `scale(${zoom})`,
                }}
              >
                <div aria-hidden="true">
                  {layout.lanes.map((lane) => (
                    <span
                      className="graph-lane-label"
                      key={lane.id}
                      style={{ left: lane.x, width: cardWidth }}
                    >
                      {lane.label}
                    </span>
                  ))}
                </div>
                <svg
                  className={`graph-edges${operationRunning ? ' is-flowing' : ''}`}
                  width={layout.width}
                  height={layout.height}
                  aria-hidden="true"
                  focusable="false"
                >
                  {layout.edges.map((edge) => {
                    const dimmed = searching && !matches.has(edge.from) && !matches.has(edge.to)
                    const classes = [
                      'graph-edge',
                      `graph-edge--${edge.relation}`,
                      path.has(edge.to) && 'is-trouble',
                      dimmed && 'is-dimmed',
                    ]
                    return (
                      <path
                        key={edge.id}
                        className={classes.filter(Boolean).join(' ')}
                        d={edgePath(edge)}
                      />
                    )
                  })}
                </svg>

                <ul className="graph-nodes" aria-label={label}>
                  {ordered.map((node) => {
                    const group = grouped.groups.get(node.uid)
                    const cardProps = {
                      className: [
                        'graph-card',
                        node.virtual && 'graph-card--virtual',
                        group && 'graph-card--group',
                        selectedUid === node.uid && 'is-selected',
                        searching && !matches.has(node.uid) && 'is-dimmed',
                      ]
                        .filter(Boolean)
                        .join(' '),
                      'data-changed': changed.has(node.uid) || undefined,
                      'data-tone': statusMeta('health', node.healthStatus).tone,
                    }
                    return (
                      <li
                        key={node.uid}
                        className="graph-node"
                        style={{ left: node.x, top: node.y, width: cardWidth, height: cardHeight }}
                      >
                        {node.virtual ? (
                          <div
                            {...cardProps}
                            role="group"
                            aria-label={`External load balancer ${node.name}`}
                          >
                            <CardContent node={node} />
                          </div>
                        ) : group ? (
                          <button
                            type="button"
                            {...cardProps}
                            aria-label={`${node.name}, show each`}
                            onClick={() => setExpanded(new Set([...expanded, node.uid]))}
                          >
                            <CardContent node={node} />
                          </button>
                        ) : (
                          <ResourceMenu
                            node={node}
                            actions={actions}
                            trigger={
                              <button
                                type="button"
                                {...cardProps}
                                aria-label={`Actions for ${node.kind} ${node.name}`}
                              >
                                <CardContent node={node} />
                              </button>
                            }
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            </div>
          </div>
        </>
      )}

      <AlsoManaged nodes={searching ? listed.filter(matchesSearch) : listed} actions={actions} />
    </div>
  )
}
