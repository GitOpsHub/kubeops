import type { CloudSource } from '../../api/inventory'
import { ProviderLogo } from '../../components/BrandIcons'
import { Tag } from '../../components/ui/Badge'
import { NotReported } from './NotReported'

const visiblePlatformIds = 2

type Props = {
  ids: string[]
  /** Known sources, by ID; an unknown ID still shows, as itself. */
  sources?: Map<string, CloudSource>
}

/**
 * Platforms read by source name and provider logo; the raw ID, which is what
 * filters and the API use, stays in the title for comparing or copying. Two are
 * shown so the row keeps to one line, and the rest are counted and named on
 * hover; the expanded row lists every target.
 */
export function PlatformIds({ ids, sources }: Props) {
  if (ids.length === 0) return <NotReported />
  const overflow = ids.slice(visiblePlatformIds)
  const nameOf = (id: string) => sources?.get(id)?.name ?? id
  return (
    <span className="platform-ids">
      {ids.slice(0, visiblePlatformIds).map((id) => {
        const source = sources?.get(id)
        return (
          <Tag key={id} mono={!source} title={source ? `${source.name} · ${id}` : id}>
            {source && <ProviderLogo provider={source.provider} className="platform-logo" />}
            {nameOf(id)}
          </Tag>
        )
      })}
      {overflow.length > 0 && (
        <Tag count title={overflow.map(nameOf).join(', ')}>
          +{overflow.length}
        </Tag>
      )}
    </span>
  )
}
