import type { ReactNode } from 'react'
import type { LogResourceRef } from '../../api/argo'
import { ChevronDownIcon } from '../../components/icons'
import { Kbd } from '../../components/ui/Kbd'
import { StatusMark } from '../../components/ui/StatusMark'
import { defaultLogCapacity, maxLogCapacity } from './log-buffer'
import { statusTones, streamStatusText } from './log-options'
import { LogLines } from './LogLines'
import { LogPicker } from './LogPicker'
import { LogState } from './LogState'
import { LogToolbar } from './LogToolbar'
import { useLogViewer } from './useLogViewer'
import './log-viewer.css'

export type LogViewerProps = {
  onboardingId: string
  targetId: string
  resource: LogResourceRef
  /** What comes before the container in the path, e.g. target and resource. */
  pickers?: ReactNode
  /** A link at the far end of the path. */
  end?: ReactNode
  /** Preselects a container, e.g. from a deep link. */
  initialContainer?: string
  /** Called when the reader picks a container, so links can carry the choice. */
  onContainerChange?: (container: string) => void
  /** Lines kept in memory; 10,000 by default, at most 50,000. */
  capacity?: number
}

/**
 * The one log viewer: a resource's live logs with the controls an operator
 * reaches for while debugging. It fills whatever box it is given, so the
 * sheet, a detail tab, and the full-page route all host the same thing.
 */
export function LogViewer({ resource, pickers, end, capacity, ...props }: LogViewerProps) {
  const { scrollRef, ...view } = useLogViewer({ resource, capacity, ...props })
  const { stream, lines, visible, containers, newLines } = view
  const { status } = stream
  const kept = Math.min(capacity ?? defaultLogCapacity, maxLogCapacity)

  return (
    <div
      className={['log-viewer', view.wrap && 'is-wrapped', view.fullscreen && 'is-fullscreen']
        .filter(Boolean)
        .join(' ')}
    >
      {(pickers || end || containers.length > 1) && (
        <div className="log-context">
          {pickers}
          {containers.length > 1 && (
            <LogPicker
              label="Container"
              prefix={pickers ? undefined : 'Container'}
              value={view.container}
              onChange={view.chooseContainer}
            >
              {containers.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.init ? `${item.name} (init)` : item.name}
                </option>
              ))}
            </LogPicker>
          )}
          {end && <span className="log-context-end">{end}</span>}
        </div>
      )}
      <LogToolbar view={view} />

      <div className="log-body">
        <LogState view={view} name={resource.name} />
        {/* Mounted with the first lines: until then the state above says what
            is happening, and an empty region would only be noise. */}
        {visible.length > 0 && <LogLines view={view} scrollRef={scrollRef} name={resource.name} />}
        {newLines > 0 && (
          <button type="button" className="log-new" onClick={view.jumpToLatest}>
            {newLines.toLocaleString()} new {newLines === 1 ? 'line' : 'lines'}
            <ChevronDownIcon aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="log-footer">
        <span className="log-status">
          <StatusMark
            tone={statusTones[status]}
            inFlight={status === 'connecting' || status === 'reconnecting'}
          />
          {streamStatusText(status, stream.held, stream.reconnectAttempt)}
        </span>
        {(status === 'live' || view.paused) && (
          <button
            type="button"
            className="link-button"
            aria-label={view.paused ? 'Resume stream' : 'Pause stream'}
            onClick={() => view.setPaused(!view.paused)}
          >
            {view.paused ? 'Resume' : 'Pause'}
          </button>
        )}
        {status === 'ended' && lines.length > 0 && (
          <button type="button" className="link-button" onClick={stream.restart}>
            Stream again
          </button>
        )}
        <span>
          Showing the latest {lines.length.toLocaleString()} lines
          <span className="log-kept">, up to {kept.toLocaleString()} kept</span>
        </span>
        {view.levels.length > 0 && (
          <span>{visible.length.toLocaleString()} at selected levels</span>
        )}
        {!view.follow && (
          <button type="button" className="link-button log-jump" onClick={view.jumpToLatest}>
            Jump to latest <Kbd>End</Kbd>
          </button>
        )}
      </div>
    </div>
  )
}
