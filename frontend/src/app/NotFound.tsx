import { Link, useLocation } from 'react-router-dom'
import { EmptyState } from '../components/ui/EmptyState'

export function NotFound() {
  const { pathname } = useLocation()
  return (
    <section className="page page--sheet" aria-labelledby="not-found-heading">
      <EmptyState
        titleAs="h1"
        title={<span id="not-found-heading">Page not found</span>}
        description={
          <>
            Nothing is at <code className="mono">{pathname}</code>. The link may be out of date.
          </>
        }
        action={<Link to="/">Go to Overview</Link>}
      />
    </section>
  )
}
