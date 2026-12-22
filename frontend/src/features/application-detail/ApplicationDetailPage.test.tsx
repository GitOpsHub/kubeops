import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import {
  buildApplication,
  buildArgoStatus,
  buildEvent,
  buildOperation,
  buildResource,
  buildRevision,
  buildTarget,
  mockAPI,
} from '../../test/mock-api'
import { renderApp } from '../../test/render'
import { applicationTabHref } from './detail-links'
import { useChangeFlash } from './useChangeFlash'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('application detail page', () => {
  it('identifies the release by where it runs and orders its actions', async () => {
    mockAPI({ applications: [buildApplication()] })
    renderApp('/applications/onboarding-1')

    expect(
      await screen.findByRole('heading', { level: 1, name: 'payments-api' }),
    ).toBeInTheDocument()
    expect(screen.getByText('prod us-east-1')).toBeInTheDocument()
    expect(screen.getByLabelText('Application sync: Out of Sync')).toBeInTheDocument()

    const actions = screen.getByRole('group', { name: 'Application actions' })
    const order = [
      within(actions).getByRole('button', { name: 'Manifests' }),
      within(actions).getByRole('button', { name: 'Scale' }),
      within(actions).getByRole('button', { name: 'More application actions' }),
      within(actions).getByRole('button', { name: 'Sync 1 target' }),
    ]
    for (let index = 1; index < order.length; index++) {
      expect(
        order[index - 1].compareDocumentPosition(order[index]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('shows the release status beside sync, which alone can mislead', async () => {
    mockAPI({
      applications: [
        buildApplication({ status: 'failed', targets: [buildTarget({ syncStatus: 'Synced' })] }),
      ],
    })
    renderApp('/applications/onboarding-1')

    expect(await screen.findByLabelText('Application status: failed')).toBeInTheDocument()
    expect(screen.getByLabelText('Application sync: Synced')).toBeInTheDocument()
  })

  it('names the clusters that rejected a sync and why', async () => {
    const { fetchMock } = mockAPI({ applications: [buildApplication()] })
    const fallback = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) => {
      if (String(request).endsWith('/onboarding-1/sync')) {
        return Response.json(
          buildApplication({
            status: 'failed',
            targets: [buildTarget({ status: 'failed', message: 'Argo CD could not be reached.' })],
          }),
        )
      }
      return fallback(request, init)
    })
    const user = userEvent.setup()
    renderApp('/applications/onboarding-1')

    await user.click(await screen.findByRole('button', { name: 'Sync 1 target' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Sync 1 target' }))
    expect(
      await screen.findByText(`${buildTarget().clusterName}: Argo CD could not be reached`),
    ).toBeInTheDocument()
  })

  it('keeps a failed offboard in its dialog so it can be retried', async () => {
    const { fetchMock } = mockAPI({ applications: [buildApplication()] })
    const fallback = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) => {
      if (String(request).endsWith('/onboarding-1/offboard')) {
        return Response.json({ error: 'database is unavailable' }, { status: 503 })
      }
      return fallback(request, init)
    })
    const user = userEvent.setup()
    renderApp('/applications/onboarding-1')

    await user.click(await screen.findByRole('button', { name: 'More application actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Offboard' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.type(within(dialog).getByRole('textbox'), 'payments-api')
    await user.click(within(dialog).getByRole('button', { name: 'Offboard application' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('database is unavailable')
  })

  it('links each target row to its logs and keeps the Argo CD link', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({ id: 'target-1', clusterName: 'prod-us-east' }),
            buildTarget({ id: 'target-2', clusterName: 'prod-eu', region: 'eu-west-1' }),
          ],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')

    const eu = await screen.findByRole('group', { name: 'Deployment target prod-eu' })
    expect(within(eu).getByRole('link', { name: 'Logs for prod-eu' })).toHaveAttribute(
      'href',
      '/applications/onboarding-1/logs?target=target-2',
    )
    expect(within(eu).getByRole('link', { name: 'Open prod-eu in Argo CD' })).toBeInTheDocument()
  })

  it('keeps the tab and the cluster in the URL across every per-target tab', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({ id: 'target-1', clusterName: 'prod-us-east' }),
            buildTarget({ id: 'target-2', clusterName: 'prod-eu', region: 'eu-west-1' }),
          ],
        }),
      ],
      resources: [buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' })],
    })
    renderApp(applicationTabHref('onboarding-1', 'logs', { target: 'target-2' }))
    const user = userEvent.setup()

    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Resources',
      'Sync',
      'Logs',
      'Events',
      'History',
      'Chart & values',
      'Timeline',
    ])
    expect(screen.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true')
    const clusters = screen.getByRole('radiogroup', { name: 'Choose a cluster' })
    expect(within(clusters).getByRole('radio', { name: /prod-eu/ })).toBeChecked()
    // The main Deployment streams by default.
    const logs = await screen.findByLabelText('Live logs for payments-api')
    expect(logs).toHaveTextContent('server started on :8080')
    expect(screen.getByRole('link', { name: 'Full screen' })).toHaveAttribute(
      'href',
      '/applications/onboarding-1/logs?target=target-2&kind=Deployment&name=payments-api&namespace=payments',
    )

    // The cluster choice survives a tab change.
    await user.click(screen.getByRole('tab', { name: 'Sync' }))
    expect(await screen.findByText('No sync has run on prod-eu yet')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /prod-eu/ })).toBeChecked()
  })

  it('keeps the tab but not the old cluster or event scope when the release changes', async () => {
    mockAPI({
      applications: [
        buildApplication(),
        buildApplication({
          id: 'onboarding-2',
          environment: 'dev',
          targets: [buildTarget({ id: 'target-9', clusterName: 'dev-us-east' })],
        }),
      ],
    })
    renderApp('/applications/onboarding-1?tab=events&target=target-1&uid=uid-pod')
    const user = userEvent.setup()

    expect(await screen.findByText(/Showing events for/)).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'View dev-us-east-1 release' }))
    expect(
      await screen.findByRole('group', { name: 'Deployment target dev-us-east' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Events' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText(/Showing events for/)).not.toBeInTheDocument()
  })

  it('leaves the way back from a missing application to one button', async () => {
    mockAPI({ applications: [] })
    renderApp('/applications/nope')
    await screen.findByRole('heading', { level: 1, name: 'Application not found' })
    const main = within(screen.getByRole('main'))
    expect(main.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Back to applications',
    ])
  })

  it('opens the Sync tab from the running sync in the header', async () => {
    const target = buildTarget()
    mockAPI({
      applications: [buildApplication({ targets: [target] })],
      argoStatuses: {
        'target-1': buildArgoStatus(target, { operation: buildOperation({ phase: 'Running' }) }),
      },
    })
    renderApp('/applications/onboarding-1?tab=chart')
    const user = userEvent.setup()

    const running = await screen.findByRole('button', { name: /^Syncing prod-us-east/ })
    expect(running).toHaveTextContent(/Syncing prod-us-east\s*\d+:\d\d/)
    await user.click(running)
    expect(screen.getByRole('tab', { name: 'Sync' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('heading', { name: 'Sync on prod-us-east' })).toBeInTheDocument()
  })

  it('flows the resource graph edges only while the selected cluster syncs', async () => {
    const running = buildTarget({ id: 'target-1', clusterName: 'prod-us-east' })
    const idle = buildTarget({ id: 'target-2', clusterName: 'prod-eu', region: 'eu-west-1' })
    mockAPI({
      applications: [buildApplication({ targets: [running, idle] })],
      resources: [
        buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' }),
        buildResource({
          uid: 'uid-rs',
          kind: 'ReplicaSet',
          name: 'payments-api-1',
          parentUid: 'uid-dep',
        }),
      ],
      argoStatuses: {
        'target-1': buildArgoStatus(running, { operation: buildOperation({ phase: 'Running' }) }),
      },
    })
    const { container } = renderApp('/applications/onboarding-1?target=target-1')
    const user = userEvent.setup()

    await screen.findByRole('button', { name: /^Syncing prod-us-east/ })
    await waitFor(() => expect(container.querySelector('.graph-edges.is-flowing')).not.toBeNull())

    await user.click(screen.getByRole('radio', { name: /prod-eu/ }))
    await waitFor(() => expect(container.querySelector('.graph-edges')).not.toBeNull())
    expect(container.querySelector('.graph-edges.is-flowing')).toBeNull()
  })

  it('opens on the cluster in trouble and stays on it when another gets worse', async () => {
    const east = buildTarget({ id: 'target-1', clusterName: 'prod-us-east', status: 'healthy' })
    const eu = buildTarget({ id: 'target-2', clusterName: 'prod-eu', region: 'eu-west-1' })
    const healthy = { syncStatus: 'Synced', healthStatus: 'Healthy', status: 'healthy' as const }
    const broken = { healthStatus: 'Degraded', status: 'failed' as const }
    const { state } = mockAPI({
      applications: [
        buildApplication({
          targets: [
            { ...east, ...healthy },
            { ...eu, ...broken },
          ],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')
    expect(await screen.findByRole('radio', { name: /prod-eu/ })).toBeChecked()

    state.applications = [
      buildApplication({
        targets: [
          { ...east, ...broken },
          { ...eu, ...healthy },
        ],
      }),
    ]
    await waitFor(
      () =>
        expect(
          within(screen.getByRole('group', { name: 'Deployment target prod-us-east' })).getByRole(
            'img',
            { name: /degraded/i },
          ),
        ).toBeInTheDocument(),
      { timeout: 12_000 },
    )
    expect(screen.getByRole('radio', { name: /prod-eu/ })).toBeChecked()
  }, 15_000)

  it('lists the first six clusters and the rest on request', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: Array.from({ length: 8 }, (_, index) =>
            buildTarget({ id: `target-${index}`, clusterName: `cluster-${index}` }),
          ),
        }),
      ],
    })
    renderApp('/applications/onboarding-1')
    const more = await screen.findByRole('button', { name: 'Show 2 more' })
    expect(screen.getAllByRole('radio', { name: /cluster-/ })).toHaveLength(6)
    await userEvent.setup().click(more)
    expect(screen.getAllByRole('radio', { name: /cluster-/ })).toHaveLength(8)
  })

  it('has a heading and says what failed when the application cannot be loaded', async () => {
    const { fetchMock } = mockAPI({ applications: [buildApplication()] })
    const fallback = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) =>
      String(request).endsWith('/application-onboardings/onboarding-1')
        ? Response.json({ error: 'database is unavailable' }, { status: 503 })
        : fallback(request, init),
    )
    renderApp('/applications/onboarding-1')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Application could not be loaded' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('database is unavailable')
  })

  it('merges audit, commits, deploys, and warnings into the timeline', async () => {
    const target = buildTarget()
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
    mockAPI({
      applications: [buildApplication({ targets: [target], createdAt: at(600) })],
      operations: [
        {
          id: 'op-1',
          onboardingId: 'onboarding-1',
          targetId: null,
          kind: 'rollback',
          params: { commitSha: 'aaa1111aaaa0000', valuesCommitSha: 'ddd4444aaaa0000' },
          result: 'succeeded',
          createdAt: at(5),
        },
        {
          id: 'op-2',
          onboardingId: 'onboarding-1',
          targetId: null,
          kind: 'sync',
          params: {
            prune: false,
            force: false,
            applyOutOfSyncOnly: false,
            targetIds: ['target-1'],
          },
          result: 'succeeded',
          createdAt: at(30),
        },
      ],
      revisions: [
        buildRevision({
          sha: 'ddd4444aaaa0000',
          message: 'Roll back prod/us-east-1 values to aaa1111',
          committedAt: at(5),
          current: true,
        }),
      ],
      argoStatuses: {
        'target-1': buildArgoStatus(target, {
          history: [
            {
              id: 3,
              revisions: ['1.2.3', 'ddd4444aaaa0000'],
              deployStartedAt: at(4),
              deployedAt: at(4),
              initiatedBy: { automated: true },
            },
          ],
        }),
      },
      targetEvents: {
        'target-1': [
          buildEvent({
            type: 'Warning',
            reason: 'SyncError',
            message: 'hook failed',
            lastSeen: at(20),
          }),
          buildEvent({ reason: 'ResourceUpdated', lastSeen: at(21) }),
        ],
      },
    })
    renderApp('/applications/onboarding-1?tab=timeline')

    expect(await screen.findByText('Values rolled back to aaa1111')).toBeInTheDocument()
    expect(screen.getByText('Sync requested')).toBeInTheDocument()
    expect(screen.getByText('prod-us-east, no prune')).toBeInTheDocument()
    expect(screen.getAllByText('via KubeOps')).toHaveLength(2)
    expect(screen.getByText('Roll back prod/us-east-1 values to aaa1111')).toBeInTheDocument()
    expect(screen.getByText('Deployed to prod-us-east')).toBeInTheDocument()
    expect(screen.getByText('values ddd4444, chart 1.2.3')).toBeInTheDocument()
    expect(screen.getByText('SyncError on prod-us-east')).toBeInTheDocument()
    // Normal events stay in the Events tab; the timeline carries warnings.
    expect(screen.queryByText(/ResourceUpdated/)).not.toBeInTheDocument()
    expect(screen.getByText('Onboarded')).toBeInTheDocument()
  })

  it('has no detectable accessibility violations on any tab', async () => {
    const target = buildTarget()
    mockAPI({
      applications: [buildApplication({ targets: [target] })],
      resources: [buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' })],
      argoStatuses: {
        'target-1': buildArgoStatus(target, {
          operation: buildOperation({
            phase: 'Running',
            resources: [
              {
                group: 'apps',
                version: 'v1',
                kind: 'Deployment',
                namespace: 'payments',
                name: 'payments-api',
                status: 'Synced',
                syncPhase: 'Sync',
              },
            ],
          }),
        }),
      },
      targetEvents: { 'target-1': [buildEvent({ type: 'Warning', reason: 'BackOff' })] },
      revisions: [buildRevision({ current: true }), buildRevision({ sha: 'bbb2222aaaa0000' })],
    })
    const { container } = renderApp('/applications/onboarding-1')
    const user = userEvent.setup()
    await screen.findByRole('button', { name: /^Syncing prod-us-east/ })

    const ready: Record<string, () => Promise<unknown>> = {
      Resources: () => screen.findByRole('button', { name: 'Actions for Deployment payments-api' }),
      Sync: () => screen.findByRole('heading', { name: 'Sync on prod-us-east' }),
      Logs: () => screen.findByText('GET /health 200'),
      'Events 1': () => screen.findByRole('region', { name: 'Pod payments-api-abc' }),
      History: () => screen.findByRole('list', { name: 'Values revisions' }),
      'Chart & values': () => screen.findByText('global-app 1.2.3'),
      Timeline: () => screen.findByText('Onboarded'),
    }
    for (const [tab, loaded] of Object.entries(ready)) {
      await user.click(screen.getByRole('tab', { name: tab }))
      await loaded()
      expect(await axe(container), tab).toHaveNoViolations()
    }
  })
})

describe('useChangeFlash', () => {
  it('flashes when the value changes, never on first render', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(({ value }) => useChangeFlash(value), {
      initialProps: { value: 'Progressing' },
    })
    expect(result.current).toBe(false)
    rerender({ value: 'Progressing' })
    expect(result.current).toBe(false)

    rerender({ value: 'Healthy' })
    expect(result.current).toBe(true)
    act(() => vi.advanceTimersByTime(600))
    expect(result.current).toBe(false)
  })
})
