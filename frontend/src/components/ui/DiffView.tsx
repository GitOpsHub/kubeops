import type { ReactNode } from 'react'
import { pairDiffLines, type DiffLine } from '../../lib/diff-lines'
import './DiffView.css'

type Props = {
  lines: DiffLine[]
  /** Names the diff, e.g. "Values changed by 3f2a91c". */
  label: string
  /** Before and after side by side; a phone always gets one column. */
  split?: boolean
}

const signs = { add: '+', del: '−', same: ' ', skip: '⋯' }

function LineText({ line }: { line: DiffLine }) {
  return (
    <>
      <span className="diff-sign" aria-hidden="true">
        {signs[line.kind]}
      </span>
      <span className="diff-text">
        {line.kind === 'add' && <span className="sr-only">Added: </span>}
        {line.kind === 'del' && <span className="sr-only">Removed: </span>}
        {line.text || ' '}
      </span>
    </>
  )
}

function Row({ kind, children }: { kind: DiffLine['kind']; children: ReactNode }) {
  return (
    <div className="diff-line" data-kind={kind}>
      {children}
    </div>
  )
}

function Number({ value }: { value?: number }) {
  return (
    <span className="diff-no" aria-hidden="true">
      {value}
    </span>
  )
}

function Column({ lines, side }: { lines: (DiffLine | null)[]; side: 'old' | 'new' }) {
  return (
    // Each side scrolls sideways on its own, so each is a stop for the arrow keys.
    <div
      className="diff-column"
      role="group"
      aria-label={side === 'old' ? 'Before' : 'After'}
      tabIndex={0}
    >
      <div className="diff-lines">
        {lines.map((line, index) =>
          line ? (
            <Row key={index} kind={line.kind}>
              <Number value={side === 'old' ? line.oldNo : line.newNo} />
              <LineText line={line} />
            </Row>
          ) : (
            <div key={index} className="diff-line diff-line--blank" aria-hidden="true" />
          ),
        )}
      </div>
    </div>
  )
}

/**
 * One look for every difference: values between commits, and a manifest
 * against the cluster. Signs and hidden words say what the tint says. Long
 * lines scroll inside the frame.
 */
export function DiffView({ lines, label, split = false }: Props) {
  const pairs = split ? pairDiffLines(lines) : []
  return (
    <div
      className={split ? 'diff-view diff-view--split' : 'diff-view'}
      role="region"
      aria-label={label}
      tabIndex={split ? undefined : 0}
    >
      {split ? (
        <>
          <Column side="old" lines={pairs.map((pair) => pair.left)} />
          <Column side="new" lines={pairs.map((pair) => pair.right)} />
        </>
      ) : (
        <div className="diff-lines">
          {lines.map((line, index) => (
            <Row key={index} kind={line.kind}>
              <Number value={line.oldNo} />
              <Number value={line.newNo} />
              <LineText line={line} />
            </Row>
          ))}
        </div>
      )}
    </div>
  )
}
