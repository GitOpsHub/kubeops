import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import { renderApp } from '../test/render'
import { buildApplication, buildSyncRun, mockAPI } from '../test/mock-api'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A `matchMedia` where only the given max-width queries match, as on a narrow screen. */
function stubViewport(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const maxWidth = /max-width:\s*(\d+)px/.exec(query)
    return {
      matches: maxWidth ? width <= Number(maxWidth[1]) : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }
  })
}

describe('app shell', () => {
  it('marks the section in the sidebar, and adds a breadcrumb below the top level', async () => {
    mockAPI({ applications: [buildApplication()] })
    const user = userEvent.setup()
    renderApp('/clusters')

    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Clusters' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // The sidebar and the heading already say so; a breadcrumb would be a third.
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument()

    await user.click(within(nav).getByRole('link', { name: 'Applications' }))
    await user.click(await screen.findByRole('link', { name: 'payments-api' }))

    // The detail breadcrumb links back to the section and names the application.
    await screen.findByRole('heading', { name: 'payments-api', level: 1 })
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(breadcrumb).getByRole('link', { name: 'Applications' })).toHaveAttribute(
      'href',
      '/applications',
    )
    expect(within(breadcrumb).getByText('payments-api')).toHaveAttribute('aria-current', 'page')
  })

  it('collapses the sidebar, keeps link names, and remembers the choice', async () => {
    mockAPI()
    const user = userEvent.setup()
    const view = renderApp()

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(document.querySelector('.app-shell')).toHaveClass('is-collapsed')
    expect(store.get('kubeops.sidebar')).toBe('collapsed')
    // Labels are only visually hidden, so every link keeps its name.
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Cloud sources' })).toBeInTheDocument()

    view.unmount()
    renderApp()
    expect(document.querySelector('.app-shell')).toHaveClass('is-collapsed')
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(document.querySelector('.app-shell')).not.toHaveClass('is-collapsed')
  })

  it('opens the navigation drawer and closes it after navigating', async () => {
    mockAPI()
    const user = userEvent.setup()
    renderApp()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' })
    await user.click(within(drawer).getByRole('link', { name: 'Cloud sources' }))

    expect(
      await screen.findByRole('heading', { name: 'Cloud sources', level: 1 }),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument()
    })
  })

  it('names a source that failed even while another is syncing', async () => {
    mockAPI({
      syncRuns: [
        buildSyncRun({ id: 'run-2', sourceId: 'gcp', sourceName: 'GCP Data', status: 'running' }),
        buildSyncRun({ id: 'run-1', status: 'failed', error: 'AccessDenied' }),
      ],
    })
    renderApp('/applications')

    expect(
      await screen.findByRole('button', { name: /^Sync status: AWS Platform failed/ }),
    ).toBeInTheDocument()
  })

  it('says when sync activity cannot be loaded', async () => {
    const { fetchMock } = mockAPI()
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) =>
      String(request).includes('/sync-runs')
        ? Response.json({ error: 'database is unavailable' }, { status: 503 })
        : original(request, init),
    )
    renderApp('/applications')

    expect(
      await screen.findByRole('button', { name: 'Sync status: Sync status unavailable' }),
    ).toBeInTheDocument()
  })

  it('moves focus into the page after a navigation, but not after a filter', async () => {
    mockAPI()
    const user = userEvent.setup()
    renderApp('/clusters')
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    // The first page is the browser's to announce.
    expect(screen.getByRole('main')).not.toHaveFocus()

    await user.click(within(nav).getByRole('link', { name: 'Cloud sources' }))
    await screen.findByRole('heading', { name: 'Cloud sources', level: 1 })
    expect(screen.getByRole('main')).toHaveFocus()

    await user.click(within(nav).getByRole('link', { name: 'Clusters' }))
    await user.click(await screen.findByRole('radio', { name: /^EKS/ }))
    expect(screen.getByRole('main')).not.toHaveFocus()
  })

  it('contains a page crash to the content area', async () => {
    mockAPI()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // An API shape the page does not expect makes the overview throw while rendering.
    const fetchMock = vi.mocked(globalThis.fetch)
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) => {
      if (String(request).includes('/overview')) return Response.json({ clusters: null })
      return original(request, init)
    })
    renderApp()

    expect(await screen.findByText('This page failed to render')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
  })

  it('auto-collapses to the icon rail on a tablet without touching the stored choice', async () => {
    stubViewport(800)
    mockAPI()
    const user = userEvent.setup()
    renderApp()

    expect(document.querySelector('.app-shell')).toHaveClass('is-collapsed')
    expect(store.has('kubeops.sidebar')).toBe(false)
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Clusters' })).toBeInTheDocument()

    // Opening the rail there is a moment's choice, not a preference.
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(document.querySelector('.app-shell')).not.toHaveClass('is-collapsed')
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(document.querySelector('.app-shell')).toHaveClass('is-collapsed')
    expect(store.has('kubeops.sidebar')).toBe(false)
  })

  it('keeps the stored expanded layout on a desktop', () => {
    stubViewport(1440)
    mockAPI()
    renderApp()
    expect(document.querySelector('.app-shell')).not.toHaveClass('is-collapsed')
  })

  it('has four places, and keeps Applications current while onboarding', async () => {
    mockAPI()
    renderApp('/applications/new')

    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Overview', 'Applications', 'Clusters', 'Cloud sources'])
    expect(within(nav).getByRole('link', { name: 'Applications' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('names the page in the top bar on a phone', async () => {
    stubViewport(390)
    mockAPI()
    renderApp('/clusters')

    expect(within(screen.getAllByRole('banner')[0]).getByText('Clusters')).toBeInTheDocument()
  })

  it('shows recent sync runs in the header menu and links to their source', async () => {
    mockAPI({
      syncRuns: [
        buildSyncRun({ id: 'run-2', status: 'running' }),
        buildSyncRun({
          id: 'run-1',
          status: 'succeeded',
          sourceId: 'gcp-platform',
          sourceName: 'Google Cloud Platform',
        }),
      ],
    })
    const user = userEvent.setup()
    renderApp()

    const trigger = await screen.findByRole('button', { name: 'Sync status: Syncing AWS Platform' })
    await user.click(trigger)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(3)
    expect(within(menu).getByRole('menuitem', { name: /Google Cloud Platform/ })).toHaveTextContent(
      'Succeeded',
    )

    await user.click(within(menu).getByRole('menuitem', { name: 'View cloud sources' }))
    expect(
      await screen.findByRole('heading', { name: 'Cloud sources', level: 1 }),
    ).toBeInTheDocument()
  })

  it('syncs stale sources on its own, says so, and reloads the readout', async () => {
    const { fetchMock, state } = mockAPI()
    const fallback = fetchMock.getMockImplementation()!
    let finish: (response: Response) => void = () => {}
    fetchMock.mockImplementation((request, init) => {
      if (String(request).endsWith('/cloud-sources/refresh')) {
        return new Promise<Response>((resolve) => (finish = resolve))
      }
      return fallback(request, init)
    })
    const user = userEvent.setup()
    renderApp('/clusters')

    expect(
      await screen.findByRole('button', { name: 'Sync status: Syncing sources' }),
    ).toBeInTheDocument()

    const run = buildSyncRun({ id: 'run-auto', trigger: 'auto', status: 'failed' })
    state.syncRuns = [run, ...state.syncRuns]
    finish(Response.json({ items: [run], intervalSeconds: 600 }))

    await user.click(
      await screen.findByRole('button', { name: /^Sync status: AWS Platform failed/ }),
    )
    expect(await screen.findByText('Sources sync automatically every 10 min.')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /Automatic/ })).toBeInTheDocument()
  })

  it('has no accessibility violations in the shell', async () => {
    mockAPI()
    const { container } = renderApp('/clusters')
    await screen.findByRole('heading', { name: 'Clusters', level: 1 })
    expect(await axe(container, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  })
})
