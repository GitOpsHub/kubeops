import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { AttentionItem } from '../../api/overview'
import { ErrorText } from '../../components/ui/ErrorText'
import { Section } from '../../components/ui/Section'
import { Skeleton } from '../../components/ui/Skeleton'
import { StatusMark } from '../../components/ui/StatusMark'
import { statusMeta, statusWord } from '../../lib/status'
import { attentionDomains, attentionReason, worstFirst } from './overview-metrics'

/** Items shown before "Show all"; the worst come first. */
const preview = 8

const kindLabels: Record<AttentionItem['kind'], string> = {
  application: 'Application',
  cluster: 'Cluster',
  source: 'Source',
}

/** What to look at, and why, worst first. Undefined items are still loading. */
export function AttentionSection({ items }: { items: AttentionItem[] | undefined }) {
  const [expanded, setExpanded] = useState(false)
  const ranked = items && worstFirst(items)
  const visible = expanded ? ranked : ranked?.slice(0, preview)

  return (
    <Section title="Needs attention" meta={items && 'worst first'} flush>
      {!visible || !items ? (
        <div aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <div className="overview-row-skeleton" key={index}>
              <Skeleton width="30%" />
              <Skeleton width={`${70 - index * 6}%`} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <ul className="attention-list">
            {visible.map((item) => {
              const domain = attentionDomains[item.kind] ?? 'lifecycle'
              const { tone, inFlight } = statusMeta(domain, item.status)
              return (
                <li className="attention-item" key={`${item.kind}-${item.id}`} data-tone={tone}>
                  <StatusMark tone={tone} inFlight={inFlight} size={14} />
                  <div className="attention-copy">
                    <p>
                      <Link className="name-link stretch-link" to={item.href}>
                        {item.name}
                      </Link>{' '}
                      <span className="attention-kind">{kindLabels[item.kind]}</span>
                    </p>
                    <ErrorText message={attentionReason(item)} />
                  </div>
                  <span className="attention-status">{statusWord(domain, item.status)}</span>
                </li>
              )
            })}
          </ul>
          {items.length > preview && (
            <div className="table-footer">
              <button
                type="button"
                className="link-button"
                aria-expanded={expanded}
                onClick={() => setExpanded((current) => !current)}
              >
                {expanded ? 'Show fewer' : `Show all ${items.length}`}
              </button>
            </div>
          )}
        </>
      )}
    </Section>
  )
}
