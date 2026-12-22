import { statusMeta, statusWord, type StatusDomain, type Tone } from '../../lib/status'
import { StatusMark } from './StatusMark'
import './Status.css'

type Props = {
  /** Where the value comes from; the same word can mean different things. */
  domain: StatusDomain
  status: string | null | undefined
  /** Overrides the canonical word. */
  label?: string
  /** Keeps the word for assistive technology and shows only the mark. */
  quiet?: boolean
  /** Overrides the derived tone when the caller knows better (e.g. a removed row). */
  tone?: Tone
  className?: string
}

/**
 * A status as a mark and a word. Healthy and unknown recede into muted text;
 * trouble and work in flight take the tone and weight.
 */
export function Status({ domain, status, label, quiet = false, tone, className = '' }: Props) {
  const meta = statusMeta(domain, status)
  const resolved = tone ?? meta.tone
  const word = label ?? statusWord(domain, status)
  return (
    <span className={`status ${className}`.trim()} data-tone={resolved}>
      <StatusMark tone={resolved} inFlight={meta.inFlight} />
      {quiet ? <span className="sr-only">{word}</span> : word}
    </span>
  )
}
