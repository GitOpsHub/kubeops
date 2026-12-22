import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '../../api/client'
import {
  deleteResource,
  getTargetResources,
  type ApplicationDeployment,
  type ResourceNode,
} from '../../api/onboarding'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { Segments } from '../../components/ui/Segments'
import { useToast } from '../../components/ui/toast-context'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { usePolledResource } from '../../hooks/usePolledResource'
import { useStoredPreference } from '../../hooks/useStoredPreference'
import { maxWidth } from '../../lib/breakpoints'
import { plural } from '../../lib/format'
import {
  emptyResourceFilters,
  filterResources,
  matchesResourceSearch,
} from '../../lib/resource-graph'
import { resourceEventsHref } from '../application-detail/detail-links'
import { LogsSheet } from '../log-viewer/LogsSheet'
import { DeleteResourceDialog } from './DeleteResourceDialog'
import { ResourceGraph } from './ResourceGraph'
import { ResourceManifestModal } from './ResourceManifestModal'
import type { ResourceActions } from './ResourceMenu'
import { toRef } from './resource-ref'
import { ResourceTable } from './ResourceTable'
import { ResourceToolbar } from './ResourceToolbar'
import './resources.css'

const pollIntervalMs = 15_000
const viewStorageKey = 'kubeops-resource-view'

type View = 'graph' | 'list'

type Props = {
  onboardingId: string
  target: ApplicationDeployment
  /** A sync is running on this target: the graph's edges flow until it ends. */
  operationRunning?: boolean
}

/**
 * Owns everything the graph and the list share: loading and polling, the
 * filters, the selected resource, deletion, and the view switch. The two views
 * are purely presentational so they cannot drift on behaviour.
 */
export function ResourceExplorer({ onboardingId, target, operationRunning = false }: Props) {
  // A tree five columns wide is a poor first look on a phone.
  const isPhone = useMediaQuery(maxWidth('sm'))
  const [view, setView] = useStoredPreference<View>(viewStorageKey, isPhone ? 'list' : 'graph')
  const [filters, setFilters] = useState(emptyResourceFilters)
  const [selected, setSelected] = useState<ResourceNode | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ResourceNode | null>(null)
  const [logNode, setLogNode] = useState<ResourceNode | null>(null)
  const [deleting, setDeleting] = useState(false)
  const toast = useToast()
  const navigate = useNavigate()

  const load = useCallback(
    (signal: AbortSignal) => getTargetResources(onboardingId, target.id, signal),
    [onboardingId, target.id],
  )
  const resources = usePolledResource(load, { intervalMs: pollIntervalMs })
  const nodes = resources.data ?? []

  const actions: ResourceActions = {
    onManifest: setSelected,
    onLogs: setLogNode,
    onDelete: setPendingDelete,
    onEvents: (node) => navigate(resourceEventsHref(onboardingId, target.id, node)),
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    setDeleting(true)
    try {
      await deleteResource(onboardingId, target.id, toRef(pendingDelete))
      toast.success(
        `${pendingDelete.kind} ${pendingDelete.name} was deleted from ${target.clusterName}.`,
        { description: 'Argo CD restores it on the next sync if Git still declares it.' },
      )
      if (selected?.uid === pendingDelete.uid) setSelected(null)
      setPendingDelete(null)
      await resources.reload()
    } catch (error) {
      toast.error('The resource could not be deleted', {
        description: errorMessage(error, 'The cluster rejected the request.'),
      })
      setPendingDelete(null)
    } finally {
      setDeleting(false)
    }
  }

  if (resources.loading) return <LoadingState label="Loading resources…" rows={8} />
  if (resources.error && !resources.data) {
    return (
      <ErrorState
        titleAs="h2"
        title="Resources could not be loaded"
        message={resources.error.message}
        onRetry={() => void resources.reload()}
      />
    )
  }

  const end = (
    <>
      <Segments<View>
        label="Resource view"
        size="sm"
        value={view}
        onChange={setView}
        options={[
          { value: 'graph', label: 'Tree' },
          { value: 'list', label: 'List' },
        ]}
      />
      <RefreshIndicator
        lastUpdated={resources.lastUpdated}
        refreshing={resources.refreshing}
        failed={Boolean(resources.error)}
      />
    </>
  )

  // The list drops what the search misses; only the tree has context to keep.
  const rows = filterResources(nodes, filters).filter((node) =>
    matchesResourceSearch(node, filters.search),
  )
  const namespaces = new Set(nodes.map((node) => node.namespace).filter(Boolean))
  const where = namespaces.size === 1 ? ` in ${[...namespaces][0]}` : ''

  return (
    <div className="resource-explorer">
      <h2 className="sr-only">Resources on {target.clusterName}</h2>
      {resources.error && (
        <Banner
          tone="error"
          title="Resources could not be refreshed"
          onRetry={() => void resources.reload()}
        >
          {resources.error.message}
        </Banner>
      )}

      {nodes.length === 0 ? (
        <EmptyState
          title="No resources reported"
          description="Argo CD has not reported any objects for this application yet. Sync it to create them."
        />
      ) : view === 'graph' ? (
        <ResourceGraph
          nodes={nodes}
          filters={filters}
          onFilters={setFilters}
          selectedUid={selected?.uid}
          actions={actions}
          label={`Resources on ${target.clusterName}`}
          operationRunning={operationRunning}
          end={end}
        />
      ) : (
        <>
          <ResourceToolbar
            nodes={nodes}
            filters={filters}
            onChange={setFilters}
            summary={`${rows.length < nodes.length ? `${rows.length} of ` : ''}${plural(nodes.length, 'resource')}${where}`}
            end={end}
          />
          {rows.length === 0 ? (
            <EmptyState
              compact
              title="No resources match these filters"
              description="Try another name, kind, or status."
              action={
                <Button onClick={() => setFilters(emptyResourceFilters)}>Clear filters</Button>
              }
            />
          ) : (
            <ResourceTable nodes={rows} actions={actions} />
          )}
        </>
      )}

      {selected && (
        <ResourceManifestModal
          node={selected}
          onboardingId={onboardingId}
          targetId={target.id}
          onClose={() => setSelected(null)}
          onDelete={() => {
            setPendingDelete(selected)
            setSelected(null)
          }}
        />
      )}

      {logNode && (
        <LogsSheet
          onboardingId={onboardingId}
          targetId={target.id}
          clusterName={target.clusterName}
          resource={toRef(logNode)}
          onClose={() => setLogNode(null)}
        />
      )}

      <DeleteResourceDialog
        node={pendingDelete}
        clusterName={target.clusterName}
        deleting={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
