import { Component, type ErrorInfo, type ReactNode } from 'react'
import { ErrorState } from '../components/ui/ErrorState'

type Props = {
  /** Changing this clears a caught error, e.g. on navigation. */
  resetKey: string
  children: ReactNode
}

type State = { error: Error | null; resetKey: string }

/**
 * Contains a render failure to the page that threw, so the shell and its
 * navigation keep working. A failed lazy-chunk load after a deploy lands here
 * too, which is why the fallback offers a full reload.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page crashed', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className="page page--sheet">
        <ErrorState
          titleAs="h1"
          title="This page failed to render"
          message={`${this.state.error.message || 'An unexpected error occurred'}. The rest of KubeOps still works.`}
          onRetry={() => window.location.reload()}
          retryLabel="Reload page"
        />
      </section>
    )
  }
}
