import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../test/render'
import {
  buildApplication,
  buildCluster,
  buildResource,
  buildTarget,
  mockAPI,
} from '../../test/mock-api'

function onboardingRequests(fetchMock: ReturnType<typeof mockAPI>['fetchMock']) {
  return fetchMock.mock.calls
    .map(([request]) => String(request))
    .filter((url) => url.includes('/application-onboardings?'))
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('applications list', () => {
  // This environment provides no localStorage, so the view preference gets an
  // in-memory stand-in. Most list tests exercise the table's rows, headers,
  // and expansion, so they opt out of the default matrix up front; tests
  // of the matrix clear that seed to see what a first visit sees.
  const storedPreferences = new Map<string, string>()
  beforeEach(() => {
    storedPreferences.clear()
    storedPreferences.set('kubeops.applications.view', 'table')
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storedPreferences.get(key) ?? null,
      setItem: (key: string, value: string) => storedPreferences.set(key, value),
      removeItem: (key: string) => storedPreferences.delete(key),
      clear: () => storedPreferences.clear(),
    })
  })

  it('switches between the environment matrix and the table', async () => {
    storedPreferences.clear()
    mockAPI({ applications: [buildApplication({})] })
    const user = userEvent.setup()
    renderApp('/applications')

    expect(
      await screen.findByRole('table', { name: 'Applications by environment' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Table' }))
    expect(await screen.findByRole('table', { name: 'Applications' })).toBeInTheDocument()
    expect(storedPreferences.get('kubeops.applications.view')).toBe('table')

    // The stored name predates the matrix and still means the default view.
    await user.click(screen.getByRole('radio', { name: 'By environment' }))
    expect(screen.queryByRole('table', { name: 'Applications' })).not.toBeInTheDocument()
    expect(storedPreferences.get('kubeops.applications.view')).toBe('tiles')
  })

  it('lists onboarded applications with environments, targets, and status', async () => {
    mockAPI({
      applications: [
        buildApplication({
          status: 'partial',
          targets: [
            buildTarget({ id: 'target-1', region: 'us-east-1' }),
            buildTarget({ id: 'target-2', region: 'eu-west-1', clusterName: 'prod-eu' }),
          ],
        }),
      ],
    })
    renderApp('/applications')

    const row = await screen.findByRole('row', { name: /payments-api/ })
    expect(within(row).getByRole('cell', { name: '2' })).toBeInTheDocument()
    expect(within(row).getByRole('cell', { name: 'prod' })).toBeInTheDocument()
    expect(within(row).getByText('Partial')).toBeInTheDocument()
    expect(within(row).getByRole('img', { name: 'Progressing, out of sync' })).toBeInTheDocument()
  })

  it('expands a row into one flat table of deployment targets', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({ id: 'target-1', region: 'us-east-1' }),
            buildTarget({ id: 'target-2', region: 'eu-west-1', clusterName: 'prod-eu' }),
          ],
        }),
      ],
    })
    renderApp('/applications')
    const user = userEvent.setup()

    expect(
      screen.queryByRole('table', { name: 'Deployment targets for payments-api' }),
    ).not.toBeInTheDocument()

    const expander = await screen.findByRole('button', {
      name: 'Show deployment targets for payments-api',
    })
    await user.click(expander)

    const targets = await screen.findByRole('table', {
      name: 'Deployment targets for payments-api',
    })
    const rows = within(targets).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    // Regions sort within the environment, so eu-west-1 leads.
    expect(within(rows[0]).getByText('eu-west-1')).toBeInTheDocument()
    expect(within(rows[0]).getByText('prod-eu')).toBeInTheDocument()
    expect(within(rows[1]).getByText('prod-us-east')).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Hide deployment targets for payments-api' }),
    )
    expect(
      screen.queryByRole('table', { name: 'Deployment targets for payments-api' }),
    ).not.toBeInTheDocument()
  })

  it('groups regional releases by application name and shows their platform IDs', async () => {
    mockAPI({
      applications: [
        buildApplication({
          id: 'onboarding-east',
          name: 'nginx',
          namespace: 'nginx-dev-us-east-1',
          environment: 'dev',
          region: 'us-east-1',
          targets: [
            buildTarget({
              id: 'target-east',
              onboardingId: 'onboarding-east',
              sourceId: 'aws-platform',
              region: 'us-east-1',
            }),
          ],
        }),
        buildApplication({
          id: 'onboarding-west',
          name: 'nginx',
          namespace: 'nginx-dev-us-west-2',
          environment: 'dev',
          region: 'us-west-2',
          targets: [
            buildTarget({
              id: 'target-west',
              onboardingId: 'onboarding-west',
              sourceId: 'gcp-platform',
              region: 'us-west-2',
            }),
          ],
        }),
      ],
    })
    renderApp('/applications')
    const user = userEvent.setup()

    const applicationLinks = await screen.findAllByRole('link', { name: 'nginx' })
    expect(applicationLinks).toHaveLength(1)
    const row = applicationLinks[0].closest('tr')
    expect(row).not.toBeNull()
    // Platforms read by source name; the raw ID lives in the chip's title.
    expect(await within(row!).findByTitle('AWS Platform · aws-platform')).toBeInTheDocument()
    expect(within(row!).getByTitle('Google Cloud Platform · gcp-platform')).toBeInTheDocument()
    expect(within(row!).getByRole('cell', { name: '2' })).toBeInTheDocument()
    expect(await screen.findByText('1 application')).toBeInTheDocument()
    // One page at every page size, so there is nothing to page through.
    expect(
      screen.queryByRole('combobox', { name: 'Applications per page' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show deployment targets for nginx' }))
    // The UUID moves off the row and into the expanded header, where it is
    // copied rather than scanned.
    expect(screen.getByText('onboarding-east')).toBeInTheDocument()
    const targets = screen.getByRole('table', { name: 'Deployment targets for nginx' })
    const targetRows = within(targets).getAllByRole('row').slice(1)
    expect(targetRows).toHaveLength(2)
    expect(within(targetRows[0]).getByText('us-east-1')).toBeInTheDocument()
    expect(within(targetRows[0]).getByText('nginx-dev-us-east-1')).toBeInTheDocument()
    expect(within(targetRows[1]).getByText('us-west-2')).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Open application' }))
    expect(
      await screen.findByRole('radio', { name: 'View dev-us-west-2 release' }),
    ).toBeInTheDocument()
  })

  it('orders expanded targets by dev, qa, and prod environment', async () => {
    mockAPI({
      applications: [
        buildApplication({
          id: 'prod-release',
          name: 'nginx',
          environment: 'prod',
          region: 'us-east-1',
          targets: [buildTarget({ id: 'target-prod', onboardingId: 'prod-release' })],
        }),
        buildApplication({
          id: 'dev-release',
          name: 'nginx',
          environment: 'dev',
          region: 'us-east-2',
          targets: [buildTarget({ id: 'target-dev', onboardingId: 'dev-release' })],
        }),
        buildApplication({
          id: 'qa-release',
          name: 'nginx',
          environment: 'qa',
          region: 'us-east-1',
          targets: [buildTarget({ id: 'target-qa', onboardingId: 'qa-release' })],
        }),
      ],
    })
    renderApp('/applications')
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', { name: 'Show deployment targets for nginx' }),
    )

    const targets = screen.getByRole('table', { name: 'Deployment targets for nginx' })
    const rows = within(targets).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
      'dev',
      'qa',
      'prod',
    ])
  })

  it('filters by application status without truncating the matched application', async () => {
    mockAPI({
      applications: [
        buildApplication({
          id: 'nginx-east',
          name: 'nginx',
          environment: 'dev',
          region: 'us-east-1',
          status: 'healthy',
          targets: [buildTarget({ id: 'target-east', onboardingId: 'nginx-east' })],
        }),
        buildApplication({
          id: 'nginx-west',
          name: 'nginx',
          environment: 'dev',
          region: 'us-west-2',
          status: 'failed',
          targets: [
            buildTarget({
              id: 'target-west',
              onboardingId: 'nginx-west',
              region: 'us-west-2',
              clusterName: 'dev-us-west',
            }),
          ],
        }),
        buildApplication({ id: 'billing', name: 'billing-api', status: 'healthy' }),
      ],
    })
    // Filtering releases server-side used to drop the failing half of nginx and
    // leave the row claiming one healthy target.
    renderApp('/applications?status=partial')

    const row = (await screen.findByRole('link', { name: 'nginx' })).closest('tr')
    expect(within(row!).getByRole('cell', { name: '2' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'billing-api' })).not.toBeInTheDocument()
  })

  it('puts the worst application first until another order is chosen', async () => {
    mockAPI({
      applications: [
        buildApplication({ id: 'alpha', name: 'alpha', status: 'healthy' }),
        buildApplication({ id: 'bravo', name: 'bravo', status: 'failed' }),
      ],
    })
    renderApp('/applications')
    const user = userEvent.setup()

    const names = async () =>
      (await screen.findAllByRole('link', { name: /^(alpha|bravo)$/ })).map(
        (link) => link.textContent,
      )
    expect(await names()).toEqual(['bravo', 'alpha'])
    expect(screen.getByRole('columnheader', { name: 'Status' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    )

    await user.click(screen.getByRole('button', { name: 'Application' }))
    expect(await names()).toEqual(['alpha', 'bravo'])

    await user.click(screen.getByRole('button', { name: 'Status' }))
    expect(await names()).toEqual(['bravo', 'alpha'])
  })

  it('applies bookmarked filters from the URL without filtering the fetch', async () => {
    const { fetchMock } = mockAPI({
      applications: [
        buildApplication({ status: 'healthy' }),
        buildApplication({ id: 'billing', name: 'billing-api', namespace: 'billing' }),
      ],
    })
    renderApp('/applications?search=payments&status=healthy')

    expect(await screen.findByRole('link', { name: 'payments-api' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'billing-api' })).not.toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: /Search applications/ })).toHaveValue('payments')
    expect(screen.getByRole('radio', { name: /^Healthy/ })).toBeChecked()

    const requests = onboardingRequests(fetchMock)
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((url) => url.includes('pageSize=200'))).toBe(true)
    expect(requests.every((url) => !url.includes('search=') && !url.includes('status='))).toBe(true)
  })

  it('debounces the search into the URL and filters in place', async () => {
    const { fetchMock } = mockAPI({
      applications: [
        buildApplication(),
        buildApplication({ id: 'billing', name: 'billing-api', namespace: 'billing' }),
      ],
    })
    renderApp('/applications')
    const user = userEvent.setup()

    await user.type(await screen.findByRole('searchbox', { name: /Search applications/ }), 'bill')

    // The chip is written from the URL, so seeing it proves the debounced write landed.
    expect(await screen.findByLabelText('Remove name filter bill')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'billing-api' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'payments-api' })).not.toBeInTheDocument()

    // Typing never refetches: the list is filtered in memory.
    const before = onboardingRequests(fetchMock).length
    await user.type(screen.getByRole('searchbox', { name: /Search applications/ }), 'ing')
    await waitFor(() =>
      expect(screen.getByLabelText('Remove name filter billing')).toBeInTheDocument(),
    )
    expect(onboardingRequests(fetchMock).length).toBe(before)
  })

  it('pages through results at the chosen page size', async () => {
    const { fetchMock } = mockAPI({
      applications: Array.from({ length: 60 }, (_, index) =>
        buildApplication({
          id: `onboarding-${index}`,
          name: `app-${String(index).padStart(2, '0')}`,
        }),
      ),
    })
    renderApp('/applications')
    const user = userEvent.setup()

    expect(await screen.findByText('Showing 1–50 of 60 applications')).toBeInTheDocument()

    await user.selectOptions(screen.getByRole('combobox', { name: 'Applications per page' }), '25')
    expect(await screen.findByText('Showing 1–25 of 60 applications')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Showing 26–50 of 60 applications')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'app-30' })).toBeInTheDocument()
    expect(onboardingRequests(fetchMock).every((url) => url.includes('pageSize=200'))).toBe(true)
  })

  it('opens an application detail from the list', async () => {
    mockAPI({ applications: [buildApplication()] })
    renderApp('/applications')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('link', { name: 'payments-api' }))

    expect(
      await screen.findByRole('heading', { name: 'payments-api', level: 1 }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Deployment target prod-us-east' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Deployment targets' })).not.toBeInTheDocument()
  })

  it('reports the failure, and no numbers, when the applications API is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ error: 'database is unavailable' }, { status: 503 }),
    )
    renderApp('/applications')

    const state = await screen.findByRole('alert')
    expect(state).toHaveTextContent('Applications could not be loaded')
    expect(state).toHaveTextContent('database is unavailable')
    expect(screen.getByRole('heading', { name: 'Applications', level: 1 })).toBeInTheDocument()
    expect(within(state).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    // A failed load is not an empty fleet, and has nothing to count or filter.
    expect(screen.queryByText('No applications yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Filter applications' })).not.toBeInTheDocument()
  })
})

describe('application detail', () => {
  it('renders compact deployment identities with namespaces and Argo deep links', async () => {
    const { fetchMock } = mockAPI({
      applications: [
        buildApplication({
          status: 'partial',
          targets: [
            buildTarget({
              id: 'target-1',
              status: 'healthy',
              syncStatus: 'Synced',
              healthStatus: 'Healthy',
            }),
            buildTarget({
              id: 'target-2',
              clusterName: 'prod-eu',
              clusterId: 'cluster-2',
              region: 'eu-west-1',
              status: 'failed',
              syncStatus: 'OutOfSync',
              healthStatus: 'Degraded',
              message: 'image pull backoff',
            }),
          ],
        }),
      ],
      resources: [
        buildResource({
          group: '',
          version: 'v1',
          kind: 'Service',
          name: 'payments-api-service',
          exposure: {
            type: 'LoadBalancer',
            addresses: ['35.237.212.233'],
            ports: ['80/TCP', '443/TCP'],
          },
        }),
      ],
    })
    renderApp('/applications/onboarding-1')

    const failing = await screen.findByRole('group', { name: 'Deployment target prod-eu' })
    expect(within(failing).getByText('eu-west-1')).toBeInTheDocument()
    expect(within(failing).getByText('image pull backoff')).toBeInTheDocument()
    expect(screen.getByTitle('registry.example.test/payments-api:2.4.1')).toHaveTextContent('2.4.1')
    expect(within(failing).getByRole('link', { name: 'Open prod-eu in Argo CD' })).toHaveAttribute(
      'href',
      'https://argo.example.test/applications/payments-api',
    )
    const syncState = await screen.findByLabelText('Application sync: Out of Sync on 1 of 2')
    expect(within(syncState).getByText('Out of sync on 1 of 2')).toHaveAttribute(
      'data-tone',
      'warn',
    )
    expect(screen.getByRole('button', { name: 'Sync 2 targets' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Scale' })).toBeEnabled()
    expect(screen.queryByText('Application state')).not.toBeInTheDocument()
    expect(screen.queryByText('Awaiting sync')).not.toBeInTheDocument()
    // The breadcrumb names the application rather than showing its ID.
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByText('payments-api'),
    ).toHaveAttribute('aria-current', 'page')
    await userEvent.click(await screen.findByText('2 endpoints'))
    const endpointBar = screen.getByRole('navigation', { name: 'Application endpoints' })
    expect(
      await within(endpointBar).findByRole('link', { name: 'http://35.237.212.233' }),
    ).toHaveAttribute('href', 'http://35.237.212.233')
    expect(
      within(endpointBar).getByRole('link', { name: 'https://35.237.212.233' }),
    ).toHaveAttribute('href', 'https://35.237.212.233')

    // The namespace is a fact of the release, beside its chart and values.
    await userEvent.click(screen.getByRole('tab', { name: 'Chart & values' }))
    expect(screen.getByText('payments')).toBeInTheDocument()

    // Credentials must stay untouched until the operator asks for them.
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('argo-access'))).toBe(false)
  })

  it('lists Kubernetes resources in ownership order and shows their detail', async () => {
    mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [
        buildResource({
          uid: 'uid-pod',
          kind: 'Pod',
          name: 'payments-api-abc',
          parentUid: 'uid-rs',
        }),
        buildResource({
          uid: 'uid-rs',
          kind: 'ReplicaSet',
          name: 'payments-api-1',
          parentUid: 'uid-dep',
        }),
        buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' }),
      ],
      manifest: '{"kind":"Deployment","metadata":{"name":"payments-api"}}',
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))

    // Owners come before the objects they own, so the tree reads top-down.
    const graph = await screen.findByRole('list', { name: 'Resources on prod-us-east' })
    const rows = within(graph).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('payments-api'),
      expect.stringContaining('payments-api-1'),
      expect.stringContaining('payments-api-abc'),
    ])

    await user.click(screen.getByRole('button', { name: 'Actions for ReplicaSet payments-api-1' }))
    await user.click(screen.getByRole('menuitem', { name: 'Manifest' }))
    expect(screen.getByText('apps/v1')).toBeInTheDocument()

    // Selecting a resource loads its live definition directly as YAML.
    expect(await screen.findByLabelText('YAML for payments-api-1')).toHaveTextContent(
      'kind: Deployment',
    )
  })

  it('shows declarative manifests without Pods or ReplicaSets', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({
              status: 'healthy',
              syncStatus: 'Synced',
              healthStatus: 'Healthy',
            }),
          ],
        }),
      ],
      resources: [
        buildResource({ uid: 'deployment', kind: 'Deployment', name: 'payments-api' }),
        buildResource({ uid: 'service', group: '', kind: 'Service', name: 'payments-service' }),
        buildResource({ uid: 'pod', kind: 'Pod', name: 'payments-api-abc' }),
        buildResource({ uid: 'replicaset', kind: 'ReplicaSet', name: 'payments-api-1' }),
      ],
      desiredManifest:
        '{"apiVersion":"apps/v1","kind":"Deployment","metadata":{"name":"payments-api"},"spec":{"replicas":2}}',
      manifest:
        '{"apiVersion":"apps/v1","kind":"Deployment","metadata":{"name":"payments-api","uid":"generated"},"spec":{"replicas":3},"status":{"readyReplicas":3}}',
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    const yamlButton = await screen.findByRole('button', { name: 'Manifests' })
    expect(screen.getByLabelText('Application sync: Synced')).toHaveTextContent('Synced')
    expect(
      yamlButton.compareDocumentPosition(screen.getByRole('button', { name: 'Sync 1 target' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await user.click(yamlButton)

    const modal = await screen.findByRole('dialog', { name: 'Kubernetes manifests' })
    const list = await within(modal).findByRole('navigation', { name: 'Resource manifests' })
    expect(
      within(list)
        .getAllByRole('button')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Deployment payments-api', 'Service payments-service'])
    const deploymentDiff = await within(modal).findByLabelText('Manifest diff for payments-api')
    // Each side of the diff says what it is.
    expect(deploymentDiff).toHaveTextContent('Git, rendered by Helm')
    expect(within(deploymentDiff).getByText('prod-us-east')).toBeInTheDocument()
    expect(deploymentDiff).toHaveTextContent('replicas: 2')
    expect(deploymentDiff).toHaveTextContent('replicas: 3')
    expect(deploymentDiff).not.toHaveTextContent('uid: generated')
    const hideGenerated = within(modal).getByLabelText('Hide generated fields')
    expect(hideGenerated).toBeChecked()

    await user.click(hideGenerated)
    expect(await within(modal).findByText('uid: generated')).toBeInTheDocument()

    await user.click(within(modal).getByRole('button', { name: 'Service payments-service' }))
    expect(
      await within(modal).findByLabelText('Manifest diff for payments-service'),
    ).toBeInTheDocument()
    await user.click(within(modal).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Kubernetes manifests' })).not.toBeInTheDocument()
  })

  it('deletes a resource only after the warning is confirmed', async () => {
    const { fetchMock } = mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    // The list view is where a row carries its own delete action.
    await user.click(await screen.findByRole('radio', { name: 'List' }))
    const openDelete = async () => {
      await user.click(
        await screen.findByRole('button', { name: 'Actions for Deployment payments-api' }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    }
    await openDelete()

    const dialog = screen.getByRole('alertdialog')
    expect(within(dialog).getByText(/recreates it on the next sync/)).toBeInTheDocument()

    // Cancelling must not touch the cluster.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
      ),
    ).toBe(false)

    await openDelete()
    await user.click(screen.getByRole('button', { name: 'Delete Deployment' }))

    const deleteCall = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
    )
    expect(String(deleteCall?.[0])).toContain('kind=Deployment')
    expect(String(deleteCall?.[0])).toContain('name=payments-api')
    expect(await screen.findByText(/was deleted from/)).toBeInTheDocument()
  })

  it('toggles between the tree and the list, remembering the choice', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' })],
    })
    const view = renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))

    // The graph is the default, and it is a graph, not a table.
    expect(await screen.findByRole('radio', { name: 'Tree' })).toBeChecked()
    expect(screen.queryByRole('columnheader', { name: /Kind/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'List' }))
    expect(await screen.findByRole('columnheader', { name: /Kind/ })).toBeInTheDocument()
    expect(store.get('kubeops-resource-view')).toBe('list')

    // A fresh mount opens on the remembered view.
    view.unmount()
    renderApp('/applications/onboarding-1')
    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    expect(await screen.findByRole('columnheader', { name: /Kind/ })).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('sorts and filters the resource list', async () => {
    mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [
        buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'api' }),
        buildResource({ uid: 'uid-pod-b', kind: 'Pod', name: 'api-b', parentUid: 'uid-dep' }),
        buildResource({ uid: 'uid-pod-a', kind: 'Pod', name: 'api-a', parentUid: 'uid-dep' }),
      ],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    await user.click(await screen.findByRole('radio', { name: 'List' }))

    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getByRole('rowheader').textContent)

    expect(names()).toEqual(['api', 'api-a', 'api-b'])

    // Sorting by kind descending puts the pods above the deployment.
    const kindHeader = screen.getByRole('columnheader', { name: /Kind/ })
    await user.click(within(kindHeader).getByRole('button'))
    expect(kindHeader).toHaveAttribute('aria-sort', 'ascending')
    await user.click(within(kindHeader).getByRole('button'))
    expect(screen.getByRole('columnheader', { name: /Kind/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    )
    expect(names()).toEqual(['api-a', 'api-b', 'api'])

    await user.click(screen.getByRole('button', { name: 'Kind All' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Pod/ }))
    // Several kinds can be ticked, so the menu waits to be closed.
    await user.keyboard('{Escape}')
    expect(names()).toEqual(['api-a', 'api-b'])
  })

  it('opens the same YAML modal from the graph card menu', async () => {
    mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    await user.click(
      await screen.findByRole('button', {
        name: 'Actions for Deployment payments-api',
      }),
    )
    await user.click(screen.getByRole('menuitem', { name: 'Manifest' }))

    const modal = await screen.findByRole('dialog')
    expect(within(modal).getByRole('heading', { name: 'payments-api' })).toBeInTheDocument()
    expect(within(modal).getByText('apps/v1')).toBeInTheDocument()
    expect(within(modal).getByRole('button', { name: 'Close' })).toBeInTheDocument()
    expect(within(modal).getAllByRole('button', { name: 'Close' })).toHaveLength(1)
    expect(await within(modal).findByLabelText('YAML for payments-api')).toHaveTextContent(
      'kind: Deployment',
    )

    // Deleting from the graph goes through the modal, then the same warning.
    await user.click(within(modal).getByRole('button', { name: 'Delete resource' }))
    expect(
      within(screen.getByRole('alertdialog')).getByText(/recreates it on the next sync/),
    ).toBeInTheDocument()
  })

  it('offers the manifest, logs, events, and delete when a resource card is clicked', async () => {
    mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [buildResource({ uid: 'uid-dep', kind: 'Deployment', name: 'payments-api' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    const resource = await screen.findByRole('button', {
      name: 'Actions for Deployment payments-api',
    })

    await user.click(resource)
    const menu = screen.getByRole('menu')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Manifest', 'Logs', 'Events', 'Delete'])
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Delete Deployment payments-api?')
  })

  it('streams live logs from the Pod resource menu', async () => {
    mockAPI({
      applications: [
        buildApplication({ targets: [buildTarget({ id: 'target-1', region: 'us-east-1' })] }),
      ],
      resources: [buildResource({ uid: 'uid-pod', kind: 'Pod', name: 'payments-api-abc' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('tab', { name: 'Resources' }))
    await user.click(
      await screen.findByRole('button', { name: 'Actions for Pod payments-api-abc' }),
    )
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Manifest',
      'Logs',
      'Events',
      'Delete',
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Logs' }))

    const logs = await screen.findByLabelText('Live logs for payments-api-abc')
    expect(logs).toHaveTextContent('server started on :8080')
    expect(logs).toHaveTextContent('GET /health 200')
    expect(screen.getByText(/Showing the latest 2 lines/)).toBeInTheDocument()
  })

  it('switches between resource, chart, and timeline tabs', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({
              id: 'target-1',
              region: 'us-east-1',
              hasRegionValues: true,
            }),
          ],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    // Target identity stays in the header while operational panels change.
    expect(
      await screen.findByRole('group', { name: 'Deployment target prod-us-east' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Resources' })).toHaveAttribute('aria-selected', 'true')

    await user.click(screen.getByRole('tab', { name: 'Chart & values' }))
    expect(screen.getByText('global-app 1.2.3')).toBeInTheDocument()
    expect(
      screen.getByRole('link', {
        name: 'payments-api/prod/us-east-1/values.yaml',
      }),
    ).toHaveAttribute(
      'href',
      'https://github.com/GitOpsHub/payments-api/blob/commit-1/prod/us-east-1/values.yaml',
    )
    expect(
      screen.getByRole('group', { name: 'Deployment target prod-us-east' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Timeline' }))
    expect(screen.getByText('Onboarded')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Deployment targets' })).not.toBeInTheDocument()
  })

  // The choice used to be compared against the raw selection, which
  // is empty until a cluster is clicked, so on first load the highlighted
  // cluster announced itself as not chosen.
  it('reports the cluster whose resources are shown as chosen from the start', async () => {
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
    const user = userEvent.setup()

    const clusters = await screen.findByRole('radiogroup', { name: 'Choose a cluster' })
    const east = within(clusters).getByRole('radio', { name: 'prod-us-east' })
    const eu = within(clusters).getByRole('radio', { name: 'prod-eu' })
    // The page opens on the worst cluster, and these two tie, so by name.
    expect(eu).toBeChecked()
    expect(east).not.toBeChecked()
    expect(await screen.findByRole('heading', { name: 'Resources on prod-eu' })).toBeInTheDocument()

    await user.click(east)

    expect(eu).not.toBeChecked()
    expect(east).toBeChecked()
    expect(
      await screen.findByRole('heading', { name: 'Resources on prod-us-east' }),
    ).toBeInTheDocument()
  })

  it('scopes deployment targets by application environment and region', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({ id: 'target-1', region: 'us-east-1' }),
            buildTarget({ id: 'target-2', region: 'eu-west-1', clusterName: 'prod-eu' }),
          ],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')
    expect(
      await screen.findByRole('group', { name: 'Deployment target prod-eu' }),
    ).toBeInTheDocument()

    expect(screen.getByText('prod us-east-1')).toBeInTheDocument()
    expect(screen.queryByText('All targets')).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Deployment target prod-eu' })).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Deployment target prod-us-east' }),
    ).toBeInTheDocument()
  })

  it('lists every regional release for the selected application', async () => {
    mockAPI({
      applications: [
        buildApplication({
          id: 'onboarding-1',
          name: 'nginx',
          namespace: 'nginx-dev-us-east-1',
          environment: 'dev',
          region: 'us-east-1',
          targets: [
            buildTarget({
              id: 'target-east-1',
              onboardingId: 'onboarding-1',
              clusterName: 'east-cluster',
              region: 'us-east-1',
            }),
          ],
        }),
        buildApplication({
          id: 'onboarding-2',
          name: 'nginx',
          namespace: 'nginx-dev-us-east-2',
          environment: 'dev',
          region: 'us-east-2',
          targets: [
            buildTarget({
              id: 'target-east-2',
              onboardingId: 'onboarding-2',
              clusterName: 'east-2-cluster',
              region: 'us-east-2',
            }),
          ],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    expect(await screen.findByRole('radio', { name: 'View dev-us-east-1 release' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'View dev-us-east-2 release' })).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'View dev-us-east-2 release' }))

    expect(await screen.findByRole('radio', { name: 'View dev-us-east-2 release' })).toBeChecked()
    expect(
      screen.getByRole('group', { name: 'Deployment target east-2-cluster' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'Deployment target east-cluster' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Chart & values' }))
    expect(screen.getByText('nginx-dev-us-east-2')).toBeInTheDocument()
  })

  // The proxy authenticates the deep link, so this panel has no reason to hold Argo
  // CD credentials or to offer them to the operator.
  it('exposes no Argo credentials on the deployment targets', async () => {
    const { fetchMock } = mockAPI({ applications: [buildApplication()] })
    renderApp('/applications/onboarding-1')

    expect(
      await screen.findByRole('link', { name: 'Open prod-us-east in Argo CD' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy password' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Username/)).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('argo-access'))).toBe(false)
  })

  it('omits Argo actions when the target has no UI access', async () => {
    mockAPI({
      applications: [
        buildApplication({
          targets: [buildTarget({ argoApplicationUrl: undefined })],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')

    expect(
      await screen.findByRole('group', { name: 'Deployment target prod-us-east' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /in Argo CD/ })).not.toBeInTheDocument()
  })

  it('shows an empty state when the application has no targets', async () => {
    mockAPI({ applications: [buildApplication({ targets: [] })] })
    renderApp('/applications/onboarding-1')

    expect(await screen.findByText('No deployment targets')).toBeInTheDocument()
    // Nothing to act on, so the actions say so rather than fail.
    expect(screen.getByRole('button', { name: 'Sync 0 targets' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Scale' })).toBeDisabled()
  })

  it('syncs every deployment target from the application detail', async () => {
    const { fetchMock } = mockAPI({
      applications: [buildApplication({ status: 'failed' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    // Sync opens the sync options rather than syncing on one click; the
    // defaults still send the same bodiless request as before.
    await user.click(await screen.findByRole('button', { name: 'Sync 1 target' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sync payments-api' })
    await user.click(within(dialog).getByRole('button', { name: 'Sync 1 target' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/application-onboardings/onboarding-1/sync'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    expect(await screen.findByText('Sync started on prod-us-east')).toBeInTheDocument()
  })

  it('scales application pods through a GitOps replica update', async () => {
    const { fetchMock, state } = mockAPI({
      applications: [buildApplication({ status: 'healthy' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Scale' }))
    expect(screen.getByRole('heading', { name: 'Scale payments-api pods' })).toBeInTheDocument()
    expect(screen.getByText(/committed to GitHub/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('Number of pods'), '5')
    await user.click(screen.getByRole('button', { name: 'Scale pods' }))

    await waitFor(() => {
      expect(state.scaledReplicas).toBe(5)
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/application-onboardings/onboarding-1/scale'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ replicas: 5 }),
        }),
      )
    })
    expect(
      await screen.findByText('Scaling prod-us-east-1 to 5 pods through GitOps.'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Scale payments-api pods' }),
    ).not.toBeInTheDocument()
  })

  it('offboards cluster resources only after confirmation and preserves GitHub', async () => {
    const { fetchMock } = mockAPI({
      applications: [buildApplication({ status: 'healthy' })],
    })
    renderApp('/applications/onboarding-1')
    const user = userEvent.setup()

    // Offboarding is destructive, so it lives behind the overflow menu rather
    // than beside Sync.
    await user.click(await screen.findByRole('button', { name: 'More application actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Offboard' }))
    expect(screen.getByText(/The GitHub repository and its values are kept/)).toBeInTheDocument()

    // The confirmation stays disarmed until the application is named back.
    const confirm = screen.getByRole('button', { name: 'Offboard application' })
    expect(confirm).toBeDisabled()
    await user.type(screen.getByRole('textbox'), 'payments-api')
    await user.click(confirm)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/application-onboardings/onboarding-1/offboard'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    // Nothing is left to operate on, so the application leaves the UI instead of
    // lingering as a dead row on the detail page.
    expect(await screen.findByRole('heading', { name: 'Applications' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'payments-api' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('No applications yet')).toBeInTheDocument()
    })
    expect(screen.queryByRole('link', { name: /payments-api/ })).not.toBeInTheDocument()
  })

  // The record and its GitHub values are deliberately preserved, so the offboarded
  // filter must still find it along with its re-onboard path.
  it('keeps an offboarded application reachable under the offboarded status', async () => {
    mockAPI({ applications: [buildApplication({ status: 'offboarded' })] })
    renderApp('/applications?status=offboarded')

    expect(await screen.findByRole('link', { name: 'payments-api' })).toBeInTheDocument()
  })

  it('does not report missing resources or a pending sync once offboarded', async () => {
    mockAPI({
      applications: [
        buildApplication({
          status: 'offboarded',
          targets: [
            buildTarget({ status: 'offboarded', syncStatus: 'Unknown', healthStatus: 'Missing' }),
          ],
        }),
      ],
    })
    renderApp('/applications/onboarding-1')

    const row = await screen.findByRole('group', { name: 'Deployment target prod-us-east' })
    expect(within(row).getByText('Offboarded')).toBeInTheDocument()
    expect(within(row).queryByText(/missing/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^Application sync:/)).not.toBeInTheDocument()
  })

  it('hides offboarded applications from the default list', async () => {
    mockAPI({ applications: [buildApplication({ status: 'offboarded' })] })
    renderApp('/applications')

    expect(await screen.findByRole('heading', { name: 'Applications' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('No applications yet')).toBeInTheDocument()
    })
    expect(screen.queryByRole('link', { name: /payments-api/ })).not.toBeInTheDocument()
  })

  it('polls every five seconds until the deployment reaches a terminal state', async () => {
    // Only the polling interval is faked so React Testing Library keeps using real
    // timers for its own async helpers.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { fetchMock, state } = mockAPI({ applications: [buildApplication()] })
    renderApp('/applications/onboarding-1')

    await screen.findByLabelText('Application sync: Out of Sync')
    const initialCalls = fetchMock.mock.calls.length

    state.applications = [
      buildApplication({
        status: 'healthy',
        targets: [
          buildTarget({ status: 'healthy', syncStatus: 'Synced', healthStatus: 'Healthy' }),
        ],
      }),
    ]
    // Nothing refreshes before the interval elapses.
    act(() => vi.advanceTimersByTime(4_000))
    expect(fetchMock.mock.calls.length).toBe(initialCalls)

    act(() => vi.advanceTimersByTime(1_000))
    await waitFor(() => {
      expect(fetchMock.mock.calls.length).toBeGreaterThan(initialCalls)
    })
    expect(await screen.findByLabelText('Application sync: Synced')).toBeInTheDocument()
    expect(screen.queryByText(/Every target is synced and healthy./)).not.toBeInTheDocument()
  })

  it('reports a missing application', async () => {
    mockAPI({ applications: [] })
    renderApp('/applications/onboarding-missing')

    expect(await screen.findByText('Application not found')).toBeInTheDocument()
  })

  it('keeps loading and reports the failure when the detail request fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ error: 'database is unavailable' }, { status: 503 }),
    )
    renderApp('/applications/onboarding-1')

    const state = await screen.findByRole('alert')
    expect(state).toHaveTextContent('Application could not be loaded')
    expect(screen.getByText('This page keeps trying on its own.')).toBeInTheDocument()
    expect(state).toHaveTextContent('database is unavailable')
    expect(within(state).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('application onboarding form', () => {
  async function next(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Next' }))
  }

  it('redirects to the new application detail after a successful submission', async () => {
    const { fetchMock } = mockAPI()
    renderApp('/applications/new')
    const user = userEvent.setup()

    expect(
      await screen.findByRole('heading', { name: 'Onboard an application' }),
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText('Application name'), 'payments-api')
    expect(screen.queryByLabelText('Namespace')).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Environment'), 'prod')
    await user.selectOptions(screen.getByLabelText('Region'), 'us-east-1')
    await next(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    await next(user)
    const preview = screen.getByRole('table', { name: 'Generated Kubernetes resources' })
    expect(
      within(preview).getByRole('row', {
        name: 'Namespace payments-api-prod-us-east-1',
      }),
    ).toBeInTheDocument()
    for (const [kind, suffix] of [
      ['Deployment', 'deployment'],
      ['Service', 'service'],
      ['ServiceAccount', 'serviceaccount'],
    ]) {
      expect(
        within(preview).getByRole('row', {
          name: `${kind} payments-api-prod-us-east-1-${suffix}`,
        }),
      ).toBeInTheDocument()
    }
    expect(
      within(preview).getByRole('row', {
        name: 'Argo CD Application payments-api-prod-us-east-1',
      }),
    ).toBeInTheDocument()
    expect(
      within(preview).getByRole('row', {
        name: 'GitHub Repository https://github.com/GitOpsHub/payments-api',
      }),
    ).toBeInTheDocument()
    expect(within(preview).getByRole('row', { name: 'GitHub Branch main' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Onboard to 1 cluster' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/application-onboardings'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            name: 'payments-api',
            namespace: 'payments-api',
            environment: 'prod',
            region: 'us-east-1',
            clusterIds: ['cluster-1'],
            valuesYaml: 'replicaCount: 2\nimage:\n  repository: nginx\n',
            regionValues: {},
          }),
        }),
      )
    })

    // The redirect happens even though the deployment is still progressing.
    expect(
      await screen.findByRole('heading', { name: 'payments-api', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Application sync: Out of Sync')).toBeInTheDocument()
    expect(screen.getByTitle('registry.example.test/payments-api:2.4.1')).toHaveTextContent('2.4.1')
    await user.click(screen.getByRole('tab', { name: 'Chart & values' }))
    expect(screen.getByText('payments-api-prod-us-east-1')).toBeInTheDocument()
  })

  it('submits the chart defaults without rendering a base values editor', async () => {
    const { fetchMock } = mockAPI()
    renderApp('/applications/new')
    const user = userEvent.setup()

    await screen.findByRole('heading', { name: 'Onboard an application' })
    expect(screen.queryByLabelText('Base Helm values YAML')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /Base Helm values/ })).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('Application name'), 'payments-api')
    await next(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    expect(screen.queryByLabelText('Base Helm values YAML')).not.toBeInTheDocument()
    await next(user)
    await user.click(screen.getByRole('button', { name: 'Onboard to 1 cluster' }))

    await waitFor(() => {
      const posted = fetchMock.mock.calls.find(
        ([url, init]) =>
          init?.method === 'POST' && String(url).endsWith('/application-onboardings'),
      )
      expect(posted).toBeDefined()
      expect(JSON.parse(String(posted?.[1]?.body)).valuesYaml).toBe(
        'replicaCount: 2\nimage:\n  repository: nginx\n',
      )
    })
  })

  it('blocks submission when the chart defaults are unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) => {
      const url = String(request)
      if (url.includes('/application-onboardings/defaults')) {
        return Response.json({ error: 'defaults are not configured' }, { status: 503 })
      }
      if (url.includes('/clusters?')) {
        return Response.json({ items: [buildCluster()], total: 1, page: 1, pageSize: 200 })
      }
      return Response.json({ error: 'not found' }, { status: 404 })
    })
    renderApp('/applications/new')
    const user = userEvent.setup()

    expect(await screen.findByRole('alert')).toHaveTextContent('defaults are not configured')
    // The Onboard button lives on the review step, so walk a valid release there.
    await user.type(screen.getByLabelText('Application name'), 'payments-api')
    await next(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    await next(user)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Onboard to 1 cluster' })).toBeDisabled()
    })
  })

  it('keeps the operator on the form when submission fails', async () => {
    mockAPI()
    renderApp('/applications/new')
    const user = userEvent.setup()

    await screen.findByRole('heading', { name: 'Onboard an application' })
    await user.type(screen.getByLabelText('Application name'), 'payments-api')
    await next(user)
    await next(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Select at least one target cluster.',
    )
    expect(screen.getByRole('heading', { name: 'Onboard an application' })).toBeInTheDocument()
  })
})
