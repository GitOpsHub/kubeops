import { useEffect, useRef } from 'react'
import { ChevronDownIcon } from '../../components/icons'
import { CopyButton } from '../../components/ui/CopyButton'
import { plural } from '../../lib/format'
import type { ApplicationEndpoint } from './application-detail'

function Endpoint({ endpoint }: { endpoint: ApplicationEndpoint }) {
  return (
    <>
      <a href={endpoint.url} target="_blank" rel="noreferrer">
        {endpoint.label}
      </a>
      <CopyButton value={endpoint.url} label={endpoint.label} />
    </>
  )
}

/**
 * Where the release answers. A disclosure rather than a menu: each line holds
 * a link and a copy button, and a menu item can only be one thing.
 */
export function EndpointsMenu({ endpoints }: { endpoints: ApplicationEndpoint[] }) {
  const ref = useRef<HTMLDetailsElement>(null)

  // `details` stays open until its summary is pressed again; a popover does not.
  useEffect(() => {
    const close = (event: Event) => {
      const details = ref.current
      if (!details?.open) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        details.open = false
        details.querySelector('summary')?.focus()
      } else if (!details.contains(event.target as Node)) {
        details.open = false
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [])

  if (endpoints.length === 0) return null
  if (endpoints.length === 1) {
    return (
      <nav className="endpoint" aria-label="Application endpoints">
        <Endpoint endpoint={endpoints[0]} />
      </nav>
    )
  }
  return (
    <details className="endpoints" ref={ref}>
      <summary>
        {plural(endpoints.length, 'endpoint')}
        <ChevronDownIcon aria-hidden="true" />
      </summary>
      <nav className="endpoints-list" aria-label="Application endpoints">
        {endpoints.map((endpoint) => (
          <div className="endpoint" key={endpoint.url}>
            <Endpoint endpoint={endpoint} />
          </div>
        ))}
      </nav>
    </details>
  )
}
