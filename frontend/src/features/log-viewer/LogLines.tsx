import type { ReactNode, RefObject } from 'react'
import { displayLine, formatLogTime, shortPodName, type MatchRange } from './log-format'
import type { LogLine } from './useLogStream'
import type { LogView } from './useLogViewer'

/** `text` from `from` to `to`, with the matches inside it marked. */
function highlight(
  text: string,
  from: number,
  to: number,
  ranges: MatchRange[] = [],
  activeStart = -1,
) {
  const parts: ReactNode[] = []
  let cursor = from
  for (const range of ranges) {
    const start = Math.max(range.start, from)
    const end = Math.min(range.end, to)
    if (start >= end) continue
    if (start > cursor) parts.push(text.slice(cursor, start))
    parts.push(
      <mark key={start} className={range.start === activeStart ? 'log-mark is-active' : 'log-mark'}>
        {text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  if (cursor < to) parts.push(text.slice(cursor, to))
  return parts
}

function LogRow({ view, line, index }: { view: LogView; line: LogLine; index: number }) {
  const { text, fieldsAt, levelWord } = displayLine(line, view.rawJson)
  const ranges = view.rangesByRow.get(index)
  const activeStart = view.active?.row === index ? view.active.start : -1
  const pod = line.podName ?? ''
  const [clock, millis] = formatLogTime(line.timestamp).split(/(?=\.\d{3}$)/)
  return (
    <>
      {view.showTimestamps && (
        <time className="log-time" dateTime={line.timestamp} title={line.timestamp}>
          {clock}
          <span className="log-millis">{millis}</span>
        </time>
      )}
      {view.showPods && (
        <span className="log-pod" title={pod}>
          {shortPodName(pod, view.podPrefix) || '—'}
        </span>
      )}
      <span className="log-message">
        {levelWord && <strong className="log-level-word">{levelWord} </strong>}
        {highlight(text, 0, fieldsAt, ranges, activeStart)}
        {fieldsAt < text.length && (
          <span className="log-fields">
            {highlight(text, fieldsAt, text.length, ranges, activeStart)}
          </span>
        )}
      </span>
    </>
  )
}

/** The scrolling log itself. Long buffers draw only the rows in view. */
export function LogLines({
  view,
  scrollRef,
  name,
}: {
  view: LogView
  scrollRef: RefObject<HTMLDivElement | null>
  name: string
}) {
  const { visible, virtualizer, active } = view
  const rowProps = (line: LogLine, index: number) => ({
    'data-index': index,
    'data-level': line.level ?? undefined,
    className: active?.row === index ? 'log-row is-current' : 'log-row',
    children: <LogRow view={view} line={line} index={index} />,
  })
  return (
    <div
      ref={scrollRef}
      className="log-scroll"
      role="log"
      aria-live="off"
      aria-label={`Live logs for ${name}`}
      style={{ '--pod-width': `${view.podWidth}ch` } as object}
      tabIndex={0}
      onScroll={view.onScroll}
      onKeyDown={view.onLogKeyDown}
    >
      {virtualizer ? (
        <div className="log-rows is-virtual" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => (
            <div
              key={item.key}
              ref={virtualizer.measureElement}
              style={{ transform: `translateY(${item.start}px)` }}
              {...rowProps(visible[item.index], item.index)}
            />
          ))}
        </div>
      ) : (
        <div className="log-rows">
          {visible.map((line, index) => (
            <div key={line.seq} {...rowProps(line, index)} />
          ))}
        </div>
      )}
    </div>
  )
}
