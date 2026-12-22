import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../test/render'
import { buildApplication, buildTarget, mockAPI } from '../../test/mock-api'

function onboardingRequests(fetchMock: ReturnType<typeof mockAPI>['fetchMock']) {
  return fetchMock.mock.calls
    .map(([request]) => String(request))
    .filter((url) => url.includes('/application-onboardings?'))
}

const storedPreferences = new Map<string, string>()

beforeEach(() => {
  storedPreferences.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storedPreferences.get(key) ?? null,
    setItem: (key: string, value: string) => storedPreferences.set(key, value),
    removeItem: (key: string) => storedPreferences.delete(key),
    clear: () => storedPreferences.clear(),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const fleet = [
  buildApplication({ id: 'a', name: 'alpha', status: 'healthy' }),
  buildApplication({ id: 'b', name: 'bravo', status: 'failed' }),
  buildApplication({ id: 'c', name: 'charlie', status: 'healthy' }),
]

describe('applications status filter', () => {
  it('counts each status and filters through the URL', async () => {
    mockAPI({ applications: fleet })
    const user = userEvent.setup()
    renderApp('/applications')

    const strip = await screen.findByRole('radiogroup', { name: 'Status' })
    expect(await within(strip).findByRole('radio', { name: 'All 3' })).toBeChecked()
    expect(within(strip).getByRole('radio', { name: 'Healthy 2' })).toBeInTheDocument()
    // A status with nothing in it keeps its place rather than vanishing.
    expect(within(strip).getByRole('radio', { name: 'Partial 0' })).toBeInTheDocument()

    await user.click(within(strip).getByRole('radio', { name: 'Failed 1' }))
    expect(within(strip).getByRole('radio', { name: 'Failed 1' })).toBeChecked()
    expect(await screen.findByRole('link', { name: 'bravo' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'alpha' })).not.toBeInTheDocument()
    expect(await screen.findByText('1 of 3 applications')).toBeInTheDocument()

    await user.click(within(strip).getByRole('radio', { name: 'All 3' }))
    expect(await screen.findByRole('link', { name: 'alpha' })).toBeInTheDocument()
  })

  it('offers offboarded without a count, since the list does not include them', async () => {
    mockAPI({
      applications: [...fleet, buildApplication({ id: 'z', name: 'zulu', status: 'offboarded' })],
    })
    const user = userEvent.setup()
    renderApp('/applications')

    const strip = await screen.findByRole('radiogroup', { name: 'Status' })
    await within(strip).findByRole('radio', { name: 'All 3' })
    await user.click(within(strip).getByRole('radio', { name: 'Offboarded' }))

    expect(await screen.findByRole('link', { name: 'zulu' })).toBeInTheDocument()
    expect(within(strip).getByRole('radio', { name: 'Offboarded 1' })).toBeChecked()
    // Only offboarded ones were loaded, so nothing is known about the others.
    expect(within(strip).getByRole('radio', { name: 'Healthy' })).toBeInTheDocument()
  })

  it('says so when nothing matches, and clears every filter at once', async () => {
    mockAPI({ applications: fleet })
    const user = userEvent.setup()
    renderApp('/applications?search=nothing&status=failed')

    expect(await screen.findByText('No applications match')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByRole('link', { name: 'alpha' })).toBeInTheDocument()
  })
})

describe('applications by environment', () => {
  const release = (environment: string, tag: string, healthStatus = 'Healthy') =>
    buildApplication({
      id: `payments-${environment}`,
      environment,
      image: `registry.example.test/payments-api:${tag}`,
      status: healthStatus === 'Healthy' ? 'healthy' : 'failed',
      targets: [
        buildTarget({
          id: `target-${environment}`,
          status: 'healthy',
          syncStatus: 'Synced',
          healthStatus,
        }),
      ],
    })

  it('puts each release under its environment, in promotion order', async () => {
    mockAPI({
      applications: [
        release('prod', '2.4.0', 'Degraded'),
        release('dev', '2.5.0'),
        ...fleet.map((item) => ({ ...item, environment: 'qa' })),
      ],
    })
    renderApp('/applications')

    const table = await screen.findByRole('table', { name: 'Applications by environment' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Application', 'dev', 'qa', 'prod'])

    const row = within(table).getByRole('rowheader', { name: 'payments-api' }).closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(
      within(cells[0]).getByRole('link', {
        name: 'payments-api dev: 2.5.0, healthy, synced, differs from prod',
      }),
    ).toHaveAttribute('href', '/applications/payments-dev')
    expect(cells[1]).toHaveTextContent('Not deployed')
    expect(
      within(cells[2]).getByRole('link', { name: 'payments-api prod: 2.4.0, degraded' }),
    ).toHaveAttribute('href', '/applications/payments-prod')
    expect(within(cells[2]).getByText('Degraded')).toBeInTheDocument()
  })

  it('sorts from its menu and keeps the order in the link', async () => {
    mockAPI({ applications: fleet })
    const user = userEvent.setup()
    renderApp('/applications')

    const names = () => screen.getAllByRole('rowheader').map((header) => header.textContent)
    await screen.findByRole('link', { name: 'bravo' })
    expect(names()).toEqual(['bravo', 'alpha', 'charlie'])

    await user.click(screen.getByRole('button', { name: 'Sort Worst first' }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'Name, Z to A' }))
    expect(names()).toEqual(['charlie', 'bravo', 'alpha'])
  })
})

describe('application platforms', () => {
  it('names each platform by its source, falling back to the raw ID', async () => {
    storedPreferences.set('kubeops.applications.view', 'table')
    mockAPI({
      applications: [
        buildApplication({
          targets: [
            buildTarget({ id: 'target-1', sourceId: 'aws-platform' }),
            buildTarget({ id: 'target-2', sourceId: 'retired-source', clusterName: 'old' }),
          ],
        }),
      ],
    })
    renderApp('/applications')

    const row = (await screen.findByRole('link', { name: 'payments-api' })).closest('tr')!
    expect(await within(row).findByText('AWS Platform')).toHaveAttribute(
      'title',
      expect.stringContaining('aws-platform'),
    )
    expect(within(row).getByText('retired-source')).toBeInTheDocument()
    expect(within(row).queryByText('aws-platform')).not.toBeInTheDocument()
  })
})

describe('applications polling', () => {
  it('refreshes the list every 20 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { fetchMock } = mockAPI({ applications: [buildApplication()] })
    renderApp('/applications')
    await screen.findByRole('link', { name: 'payments-api' })
    const initial = onboardingRequests(fetchMock).length

    act(() => vi.advanceTimersByTime(10_000))
    expect(onboardingRequests(fetchMock).length).toBe(initial)

    act(() => vi.advanceTimersByTime(10_000))
    await waitFor(() => expect(onboardingRequests(fetchMock).length).toBe(initial + 1))
  })
})

describe('releases at their worst and at their end', () => {
  it('says failed when Argo CD reports nothing', async () => {
    mockAPI({
      applications: [
        buildApplication({
          status: 'failed',
          targets: [
            buildTarget({ status: 'failed', syncStatus: 'Unknown', healthStatus: 'Unknown' }),
          ],
        }),
      ],
    })
    renderApp('/applications')
    const release = await screen.findByRole('link', {
      name: /failed, health unknown, sync unknown/,
    })
    expect(release).toHaveTextContent('Failed')
    // The glyph beside it only knows that both axes are unknown.
    expect(release.querySelector('.release-reason .status-mark')).toBeInTheDocument()
  })

  it.each(['tiles', 'table'])(
    'does not mark an offboarded application as broken (%s)',
    async (view) => {
      storedPreferences.set('kubeops.applications.view', view)
      mockAPI({
        applications: [
          buildApplication({
            status: 'offboarded',
            // What the API writes once the resources are gone.
            targets: [
              buildTarget({ status: 'offboarded', syncStatus: 'Unknown', healthStatus: 'Missing' }),
            ],
          }),
        ],
      })
      renderApp('/applications?status=offboarded')
      const table = await screen.findByRole('table', { name: /^Applications/ })
      const row = within(table).getAllByRole('row')[1]
      expect(row).toHaveTextContent('Offboarded')
      expect(row).not.toHaveTextContent(/missing/i)
      expect(row.querySelector('[data-tone="err"]')).toBeNull()
    },
  )
})
