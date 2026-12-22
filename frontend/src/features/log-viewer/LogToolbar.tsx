import type { ReactNode } from 'react'
import {
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  RegexIcon,
  SearchIcon,
} from '../../components/icons'
import { StatusMark } from '../../components/ui/StatusMark'
import { levelLabels } from './log-options'
import { logLevels } from './log-parse'
import { LogViewMenu } from './LogViewMenu'
import type { LogView } from './useLogViewer'

type ToggleProps = {
  pressed: boolean
  onChange: (pressed: boolean) => void
  label: string
  title?: string
  children: ReactNode
}

function Toggle({ pressed, onChange, label, title, children }: ToggleProps) {
  return (
    <button
      type="button"
      className="log-toggle"
      aria-pressed={pressed}
      aria-label={label}
      title={title ?? label}
      onClick={() => onChange(!pressed)}
    >
      {children}
    </button>
  )
}

function matchSummary({ matcher, matches, currentMatch }: LogView) {
  if (matcher.invalid) return 'Invalid pattern'
  if (matches.length === 0) return 'No matches'
  return `${currentMatch + 1} of ${matches.length.toLocaleString()}`
}

function Search({ view }: { view: LogView }) {
  const { matcher, matches, currentMatch, query } = view
  return (
    <div className="log-search" data-invalid={matcher.invalid || undefined}>
      <SearchIcon aria-hidden="true" />
      <input
        type="search"
        aria-label="Search logs"
        aria-invalid={matcher.invalid || undefined}
        placeholder={view.regex ? 'Regular expression' : 'Search logs'}
        value={query}
        onChange={(event) => view.changeQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          view.goToMatch(event.shiftKey ? currentMatch - 1 : currentMatch + 1)
        }}
      />
      {query && (
        <>
          <span className="log-search-count" aria-live="polite">
            {matchSummary(view)}
          </span>
          <button
            type="button"
            className="log-toggle"
            aria-label="Previous match"
            title="Previous match (Shift+Enter)"
            disabled={!matches.length}
            onClick={() => view.goToMatch(currentMatch - 1)}
          >
            <ChevronUpIcon />
          </button>
          <button
            type="button"
            className="log-toggle"
            aria-label="Next match"
            title="Next match (Enter)"
            disabled={!matches.length}
            onClick={() => view.goToMatch(currentMatch + 1)}
          >
            <ChevronDownIcon />
          </button>
        </>
      )}
      <Toggle pressed={view.caseSensitive} onChange={view.setCaseSensitive} label="Match case">
        <CaseSensitiveIcon />
      </Toggle>
      <Toggle pressed={view.regex} onChange={view.setRegex} label="Regular expression">
        <RegexIcon />
      </Toggle>
    </div>
  )
}

export function LogToolbar({ view }: { view: LogView }) {
  return (
    <div className="log-tools">
      <Search view={view} />
      <div className="log-levels" role="group" aria-label="Levels">
        {logLevels.map((level) => (
          <button
            key={level}
            type="button"
            className="log-level"
            aria-pressed={view.levels.includes(level)}
            aria-label={`${levelLabels[level]}, ${view.counts[level]} lines`}
            onClick={() => view.toggleLevel(level)}
          >
            {(level === 'error' || level === 'warn') && (
              <StatusMark tone={level === 'error' ? 'err' : 'warn'} />
            )}
            {levelLabels[level]}
            <span className="log-level-count">{view.counts[level].toLocaleString()}</span>
          </button>
        ))}
      </div>
      <div className="log-tools-end">
        <button
          type="button"
          className="log-level log-follow"
          aria-pressed={view.follow}
          title="Keep the newest line in view"
          onClick={view.follow ? view.stopFollowing : view.jumpToLatest}
        >
          Follow
        </button>
        <LogViewMenu view={view} />
      </div>
    </div>
  )
}
