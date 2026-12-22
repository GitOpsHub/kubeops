import { syncLinkState } from '../lib/sync-link'
import { MarkShape } from './ui/StatusMark'
import './SyncLink.css'

type Props = {
  sync: string
  health: string
  /** A sync operation is running, whatever the last reported sync status. */
  running?: boolean
  /**
   * `problems` prints only what departs from healthy and synced, so a settled
   * release is a glyph and nothing more. The accessible name is always whole.
   */
  words?: 'all' | 'problems' | 'none'
}

const lines = {
  synced: 'M8 6H22',
  // Two strokes across the gap: a cut, not merely a missing piece.
  drifted: 'M8 6h4M18 6h4M13 9l1.5-6M15.6 9l1.5-6',
  syncing: 'M8 6H22',
  unknown: 'M8 6H22',
}

/**
 * Git, a line, the cluster. The line is sync and the end mark is health, so
 * "synced but degraded" and "healthy but drifted" are different pictures.
 */
export function SyncLink({ sync, health, running = false, words = 'problems' }: Props) {
  const state = syncLinkState(sync, health, running)
  const text = words === 'all' ? state.all : words === 'problems' ? state.problems : ''
  return (
    <span className="sync-link">
      <svg
        width="36"
        height="12"
        viewBox="0 0 36 12"
        fill="none"
        role="img"
        aria-label={state.all}
        focusable="false"
      >
        <rect className="sync-link-git" x="1.75" y="2.75" width="6.5" height="6.5" />
        <path className="sync-link-line" data-line={state.line} d={lines[state.line]} />
        <g
          className={state.healthInFlight ? 'sync-link-end is-in-flight' : 'sync-link-end'}
          data-tone={state.healthTone}
          transform="translate(23 0)"
        >
          <MarkShape tone={state.healthTone} inFlight={state.healthInFlight} />
        </g>
      </svg>
      {text && (
        // The glyph's name already says all of it.
        <span className="sync-link-words" data-tone={state.tone} aria-hidden="true">
          {text}
        </span>
      )}
    </span>
  )
}

const legend = [
  { sync: 'Synced', health: 'Healthy', text: 'Healthy, matches Git' },
  { sync: 'OutOfSync', health: 'Healthy', text: 'Differs from Git' },
  { sync: 'Progressing', health: 'Progressing', text: 'Syncing' },
  { sync: 'Synced', health: 'Degraded', text: 'Degraded or missing' },
  { sync: 'Unknown', health: 'Unknown', text: 'Not reported' },
]

/** Explains the glyph once, above a list that uses it. */
export function SyncLinkLegend() {
  return (
    <ul className="sync-link-legend" aria-label="How to read sync and health">
      {legend.map((item) => (
        <li key={item.text}>
          <SyncLink sync={item.sync} health={item.health} words="none" />
          {item.text}
        </li>
      ))}
    </ul>
  )
}
