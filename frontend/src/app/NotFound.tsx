import { Link } from 'react-router-dom'
import { buttonClass } from '../components/ui/button-class'
import { EmptyState } from '../components/ui/EmptyState'

export function NotFound() {
  return (
    <div className="page-error">
      <EmptyState
        title={<h1 className="page-error-title">Page not found</h1>}
        description="The link may be out of date, or the page has moved."
        action={
          <Link className={buttonClass('primary')} to="/">
            Go to overview
          </Link>
        }
      />
    </div>
  )
}
