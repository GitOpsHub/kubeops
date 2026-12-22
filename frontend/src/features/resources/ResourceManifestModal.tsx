import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { resourceEventsHref } from '../application-detail/detail-links'
import { errorMessage, isAbortError } from '../../api/client'
import { getResourceManifest, type ResourceNode } from '../../api/onboarding'
import { Button } from '../../components/ui/Button'
import { Dialog, DialogClose } from '../../components/ui/Dialog'
import { DialogFooter, DialogHeader } from '../../components/ui/DialogParts'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { Status } from '../../components/ui/Status'
import { formatResourceManifest } from '../../lib/resource-manifest'
import { ManifestCode } from '../../components/ManifestCode'
import { toRef } from './resource-ref'

type Props = {
  node: ResourceNode
  onboardingId: string
  targetId: string
  onClose: () => void
  onDelete: () => void
}

/**
 * Selecting a resource opens its live YAML in one focused modal. The graph and
 * the list share this surface so their behaviour cannot drift. Argo CD
 * returns the manifest as single-line JSON; it is re-serialised as YAML, and
 * anything that does not parse is shown untouched rather than discarded.
 */
export function ResourceManifestModal({ node, onboardingId, targetId, onClose, onDelete }: Props) {
  const [manifest, setManifest] = useState('')
  const [manifestError, setManifestError] = useState('')
  const [loading, setLoading] = useState(true)
  const apiVersion = node.group ? `${node.group}/${node.version}` : node.version
  // The application page's Events tab reads these, so the link lands on this
  // object's events, on this target, without the operator re-finding it.
  const eventsHref = resourceEventsHref(onboardingId, targetId, {
    uid: node.uid,
    kind: node.kind,
    name: node.name,
    namespace: node.namespace,
  })

  useEffect(() => {
    const controller = new AbortController()
    setManifest('')
    setManifestError('')
    setLoading(true)
    void getResourceManifest(onboardingId, targetId, toRef(node), controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setManifest(formatResourceManifest(next))
      })
      .catch((error) => {
        if (!isAbortError(error))
          setManifestError(errorMessage(error, 'The manifest is unavailable'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [node, onboardingId, targetId])

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      size="lg"
      className="resource-modal"
      describedBy={false}
    >
      <DialogHeader
        kicker={
          <>
            {node.kind}, <span className="mono">{apiVersion}</span>,{' '}
            {node.namespace ? `in ${node.namespace}` : 'cluster-wide'}
          </>
        }
        title={node.name}
        titleTooltip={node.name}
        closeLabel="Close YAML"
      />

      <div className="resource-modal-meta">
        {node.healthStatus && node.healthStatus !== 'Unknown' && (
          <Status domain="health" status={node.healthStatus} />
        )}
        {node.syncStatus && <Status domain="sync" status={node.syncStatus} />}
        <Link to={eventsHref} onClick={onClose}>
          View events
        </Link>
      </div>

      <div className="resource-modal-body">
        {loading ? (
          <LoadingState label="Loading live YAML…" rows={4} columns={1} />
        ) : manifestError ? (
          <ErrorState compact title="The manifest is unavailable" message={manifestError} />
        ) : (
          <ManifestCode code={manifest} label={`YAML for ${node.name}`} />
        )}
      </div>

      <DialogFooter className="resource-modal-footer">
        <Button variant="danger" onClick={onDelete}>
          Delete resource
        </Button>
        <DialogClose asChild>
          <Button>Close</Button>
        </DialogClose>
      </DialogFooter>
    </Dialog>
  )
}
