import type { ReactNode } from 'react'
import { CopyButton } from './CopyButton'
import './FactList.css'

export type Fact = {
  label: string
  value: ReactNode
  mono?: boolean
  /** Copies the value; pass the text itself when `value` is not a string. */
  copy?: boolean | string
}

type Props = {
  items: Fact[]
  columns?: 1 | 2 | 3
}

// The end of an identifier tells siblings apart, so it is never what is cut.
const tailLength = 10
const cutFrom = 28

/**
 * Cuts from the middle to whatever width there is: the start shrinks to an
 * ellipsis and the last characters always stay. The whole value is one hidden
 * string, so find, copy, and screen readers never meet the halves.
 */
function MiddleCut({ text }: { text: string }) {
  if (text.length < cutFrom) return <span className="fact-text">{text}</span>
  return (
    <span className="fact-text fact-text--cut" title={text}>
      <span className="sr-only">{text}</span>
      <span className="fact-head" aria-hidden="true">
        {text.slice(0, -tailLength)}
      </span>
      <span aria-hidden="true">{text.slice(-tailLength)}</span>
    </span>
  )
}

/** Label left, value right, one line each. A missing value is said, not guessed. */
export function FactList({ items, columns = 1 }: Props) {
  return (
    <dl className={`fact-list fact-list--${columns}`}>
      {items.map((item) => {
        const missing = item.value === null || item.value === undefined || item.value === ''
        const copy =
          typeof item.copy === 'string'
            ? item.copy
            : item.copy && typeof item.value === 'string'
              ? item.value
              : ''
        return (
          <div className="fact" key={item.label}>
            <dt>{item.label}</dt>
            <dd className={item.mono ? 'mono' : undefined}>
              {missing ? (
                <>
                  <span aria-hidden="true">–</span>
                  <span className="sr-only">Not reported</span>
                </>
              ) : typeof item.value === 'string' ? (
                <MiddleCut text={item.value} />
              ) : (
                item.value
              )}
              {!missing && copy && <CopyButton value={copy} label={item.label.toLowerCase()} />}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
