import type { ReactNode } from 'react'
import { SpinnerIcon } from '../../components/icons'
import { Button } from '../../components/ui/Button'
import type { LogView } from './useLogViewer'

function Notice({
  title,
  children,
  action,
}: {
  title?: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="log-state" role="status">
      {title && <strong>{title}</strong>}
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

/** Why there is nothing to read, or nothing new: refused, quiet, or filtered. */
export function LogState({ view, name }: { view: LogView; name: string }) {
  const { stream, lines, visible } = view
  if (stream.status === 'error' && stream.error) {
    const forbidden = stream.error.status === 403
    return (
      <div className="log-state log-state--error" role="alert">
        <strong>{forbidden ? 'Log access isn’t configured' : 'Logs could not be streamed'}</strong>
        <p>
          {forbidden
            ? 'Argo CD refused to read logs on this cluster. Grant the KubeOps account the “logs, get” permission in Argo CD’s RBAC policy, then try again.'
            : stream.error.message}
        </p>
        <Button size="sm" onClick={stream.restart}>
          Try again
        </Button>
      </div>
    )
  }
  if (lines.length > 0) {
    if (visible.length > 0) return null
    return (
      <Notice
        action={
          <Button size="sm" onClick={() => view.setLevels([])}>
            Show all levels
          </Button>
        }
      >
        No lines at the selected levels.
      </Notice>
    )
  }
  if (stream.status === 'connecting') {
    return (
      <Notice>
        <SpinnerIcon className="log-spin" aria-hidden="true" /> Connecting to {name}…
      </Notice>
    )
  }
  if (stream.status === 'reconnecting') {
    return <Notice>The connection was lost before any lines arrived. Reconnecting…</Notice>
  }
  if (stream.status === 'ended') {
    return (
      <Notice
        title="No log lines"
        action={
          <Button size="sm" onClick={stream.restart}>
            Stream again
          </Button>
        }
      >
        {view.previous
          ? 'There is no previous container instance, or it logged nothing.'
          : 'Nothing was logged in this window. Widen the time range or tail more lines.'}
      </Notice>
    )
  }
  return <Notice>Waiting for log lines…</Notice>
}
