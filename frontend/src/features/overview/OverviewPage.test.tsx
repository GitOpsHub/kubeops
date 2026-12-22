import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import {
  buildApplication,
  buildCluster,
  buildSource,
  buildSyncRun,
  buildTarget,
  mockAPI,
} from '../../test/mock-api'
import { renderApp } from '../../test/render'

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

describe('OverviewPage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reads the overview once and the clusters behind it, but not the applications', async () => {
    const { fetchMock } = mockAPI()
    renderApp()

    await screen.findByRole('region', { name: 'Discovery' })
    const calls = fetchMock.mock.calls.map(([request]) => String(request))
    expect(calls.filter((url) => url.includes('/overview'))).toHaveLength(1)
    expect(calls.filter((url) => url.includes('/clusters?'))).toHaveLength(1)
    expect(calls.some((url) => url.includes('/application-onboardings'))).toBe(false)
  })

  it('leads with the verdict and what it covers', async () => {
    mockAPI({
      clusterStatus: 'degraded',
      applications: [buildApplication({ status: 'failed' })],
    })
    const { container } = renderApp()

    expect(
      await screen.findByText('1 application and 1 cluster need attention'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/^Checked \d\d:\d\d: application status, cluster status and source syncs$/),
    ).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('gives the page to the fleet when nothing needs attention', async () => {
    mockAPI()
    renderApp()

    expect(await screen.findByText('Nothing needs attention')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Needs attention' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Fleet' })).toHaveTextContent('6 clusters')
  })

  it('draws each cluster as a link to its drawer, under its source', async () => {
    mockAPI({
      clusters: [
        buildCluster(),
        buildCluster('degraded', { id: 'cluster-2', name: 'payments-pci' }),
        buildCluster('active', {
          id: 'cluster-3',
          name: 'gke-ml',
          sourceId: 'gcp',
          lastSeenAt: minutesAgo(300),
        }),
      ],
      sources: [
        buildSource(),
        buildSource({ id: 'gcp', provider: 'gcp', name: 'GCP Data', lastSyncStatus: 'failed' }),
      ],
    })
    renderApp()

    const aws = await screen.findByRole('list', { name: 'Clusters in AWS Platform' })
    expect(within(aws).getByRole('link', { name: 'payments-pci, Degraded' })).toHaveAttribute(
      'href',
      '/clusters?cluster=cluster-2',
    )
    // A failed source cannot vouch for its clusters, so they are dated.
    const gcp = screen.getByRole('list', { name: 'Clusters in GCP Data' })
    expect(within(gcp).getByRole('link', { name: 'gke-ml, Active as of 5h ago' })).toHaveClass(
      'is-stale',
    )
    const fleet = screen.getByRole('region', { name: 'Fleet' })
    expect(within(fleet).getByText('Last sync failed')).toBeInTheDocument()
    expect(within(fleet).getByRole('link', { name: 'GCP Data' })).toHaveAttribute(
      'href',
      '/sources?source=gcp',
    )
  })

  it('counts targets and releases, linking releases to the filtered list', async () => {
    mockAPI({
      applications: [
        buildApplication({
          status: 'failed',
          targets: [
            buildTarget({ healthStatus: 'Healthy', syncStatus: 'Synced' }),
            buildTarget({ id: 'target-2', healthStatus: 'Degraded', syncStatus: 'OutOfSync' }),
          ],
        }),
        buildApplication({ id: 'billing', name: 'billing-api', status: 'healthy', targets: [] }),
      ],
    })
    renderApp()

    const delivery = await screen.findByRole('region', { name: 'Delivery' })
    expect(delivery).toHaveTextContent('2 targets')
    expect(within(delivery).getByRole('figure', { name: 'Targets by health' })).toHaveTextContent(
      /Healthy1Degraded1/,
    )
    expect(within(delivery).getByRole('figure', { name: 'Targets by sync' })).toHaveTextContent(
      /Synced1Out of sync1/,
    )
    expect(within(delivery).getByRole('link', { name: 'Failed 1' })).toHaveAttribute(
      'href',
      '/applications?status=failed',
    )
  })

  it('charts sync activity and says how the last day went', async () => {
    mockAPI({
      syncRuns: [
        buildSyncRun({ startedAt: minutesAgo(5), completedAt: minutesAgo(4) }),
        buildSyncRun({ id: 'run-2', status: 'failed', completedAt: minutesAgo(30) }),
      ],
    })
    renderApp()

    const discovery = await screen.findByRole('region', { name: 'Discovery' })
    expect(
      within(discovery).getByText('1 of 2 runs succeeded in the last 24 h'),
    ).toBeInTheDocument()
    expect(within(discovery).getByRole('table', { name: 'Sync runs per day' })).toBeInTheDocument()
    expect(
      within(discovery).getByRole('table', { name: 'Sync run duration per day' }),
    ).toBeInTheDocument()
    expect(within(discovery).getByRole('link', { name: 'All runs' })).toHaveAttribute(
      'href',
      '/sources',
    )
  })

  it('lists every attention item, worst first, linking to filtered views', async () => {
    const user = userEvent.setup()
    mockAPI({
      clusterStatus: 'degraded',
      sources: [
        buildSource({ lastSyncStatus: 'failed', lastSyncError: 'AccessDenied' }),
        buildSource({
          id: 'gcp-platform',
          provider: 'gcp',
          name: 'GCP',
          lastSyncAt: minutesAgo(60),
        }),
      ],
      applications: Array.from({ length: 7 }, (_, index) =>
        buildApplication({ id: `app-${index}`, name: `app-${index}`, status: 'partial' }),
      ),
    })
    renderApp()

    const attention = await screen.findByRole('region', { name: 'Needs attention' })
    // Eight shown before "Show all"; errors outrank partial releases.
    const rows = within(attention).getAllByRole('listitem')
    expect(rows).toHaveLength(8)
    expect(rows[0]).toHaveTextContent(/AWS Platform\s*Source\s*AccessDenied\s*Failed/)
    expect(within(rows[0]).getByRole('link', { name: 'AWS Platform' })).toHaveAttribute(
      'href',
      '/sources?source=aws-platform',
    )

    // The API ranks a degraded cluster level with partial releases; its red mark
    // must not end up under their amber ones.
    expect(rows[1]).toHaveTextContent(/prod-us-east\s*Cluster.*Degraded/)
    expect(within(rows[1]).getByRole('link', { name: 'prod-us-east' })).toHaveAttribute(
      'href',
      '/clusters?source=aws-platform&status=degraded&search=prod-us-east',
    )
    // A release without a message still says why it is here.
    expect(rows[2]).toHaveTextContent('Some targets failed or were offboarded')

    await user.click(within(attention).getByRole('button', { name: 'Show all 10' }))
    const expanded = within(attention).getAllByRole('listitem')
    expect(expanded).toHaveLength(10)
    expect(expanded[8]).toHaveTextContent(/app-6\s*Application.*Partial/)
    expect(expanded[9]).toHaveTextContent(/GCP\s*Source.*No successful sync.*Stale/)
    expect(within(attention).getByRole('button', { name: 'Show fewer' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('explains how to add a cloud source when the fleet is empty', async () => {
    mockAPI({ sources: [], clusters: [], syncRuns: [], applications: [] })
    renderApp()

    expect(await screen.findByText('Connect a cloud source to get started')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open cloud sources' })).toHaveAttribute(
      'href',
      '/sources',
    )
    expect(screen.queryByRole('region', { name: 'Needs attention' })).not.toBeInTheDocument()
  })

  it('announces loading over a skeleton of the final layout', async () => {
    const { fetchMock } = mockAPI()
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) =>
      String(request).includes('/overview')
        ? new Promise<Response>(() => {})
        : original(request, init),
    )
    renderApp()

    expect(await screen.findByText('Loading overview…')).toBeInTheDocument()
    // The regions are already in place, so nothing jumps when the data lands.
    expect(screen.getByRole('region', { name: 'Needs attention' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Fleet' })).toBeInTheDocument()
  })

  it('offers a retry when the overview cannot be loaded', async () => {
    const user = userEvent.setup()
    const { fetchMock } = mockAPI()
    const original = fetchMock.getMockImplementation()!
    let failing = true
    fetchMock.mockImplementation(async (request, init) =>
      failing && String(request).includes('/overview')
        ? Response.json({ error: 'overview query timed out' }, { status: 500 })
        : original(request, init),
    )
    renderApp()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Overview could not be loaded')
    expect(alert).toHaveTextContent('overview query timed out')

    failing = false
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Discovery' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    {
      name: 'cannot be loaded',
      clusters: () => Response.json({ error: 'timed out' }, { status: 500 }),
      note: true,
    },
    {
      name: 'is too long to draw',
      clusters: () => Response.json({ items: [], total: 301, page: 1, pageSize: 200 }),
      note: false,
    },
  ])('falls back to totals when the cluster list $name', async ({ clusters, note }) => {
    const { fetchMock } = mockAPI({ sources: [buildSource({ clusterCount: 2 })] })
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) => {
      if (String(request).includes('/clusters?')) return clusters()
      const response = await original(request, init)
      if (!String(request).includes('/overview')) return response
      const body = await response.json()
      body.clusters.byProvider.openshift = 1
      body.clusters.total = 3
      return Response.json(body)
    })
    renderApp()

    const providers = await screen.findByRole('list', { name: 'Clusters by provider' })
    const fleet = screen.getByRole('region', { name: 'Fleet' })
    expect(within(providers).getByRole('link', { name: 'EKS 2' })).toHaveAttribute(
      'href',
      '/clusters?provider=aws',
    )
    // A provider this UI does not know still counts.
    expect(within(providers).getByText('Other 1')).toBeInTheDocument()
    expect(within(fleet).getByRole('link', { name: /Active\s*1/ })).toHaveAttribute(
      'href',
      '/clusters?status=active',
    )
    expect(within(fleet).queryByText(/could not be loaded/) !== null).toBe(note)
  })
})
