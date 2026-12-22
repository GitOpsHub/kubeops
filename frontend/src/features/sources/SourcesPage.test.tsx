import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../test/render'
import { buildSource, buildSyncRun, mockAPI } from '../../test/mock-api'

function renderSources() {
  return renderApp('/sources')
}

async function findSource(name: RegExp) {
  const table = await screen.findByRole('table', { name: 'Cloud sources' })
  return within(table).getByRole('row', { name })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('cloud sources page', () => {
  it('lists each source with its latest run and last error', async () => {
    mockAPI({
      sources: [
        buildSource(),
        buildSource({
          id: 'gcp-platform',
          provider: 'gcp',
          name: 'Google Cloud Platform',
          regions: ['-'],
          lastSyncStatus: 'failed',
          lastSyncError: 'permission denied on project',
        }),
        buildSource({ id: 'azure-off', provider: 'azure', name: 'Azure Lab', enabled: false }),
      ],
      syncRuns: [buildSyncRun({ discoveredCount: 4 })],
    })
    renderSources()

    const aws = await findSource(/AWS Platform/)
    expect(within(aws).getByRole('img', { name: 'Synced' })).toBeInTheDocument()
    expect(within(aws).getByText(/^Synced /)).toBeInTheDocument()

    const gcp = await findSource(/Google Cloud Platform/)
    expect(within(gcp).getByRole('img', { name: 'Last sync failed' })).toBeInTheDocument()
    expect(within(gcp).getByText('All regions')).toBeInTheDocument()
    expect(gcp.nextElementSibling).toHaveTextContent('permission denied on project')
    // The one to look at comes first.
    expect(gcp.compareDocumentPosition(aws)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    // A disabled source cannot be synced.
    const azure = await findSource(/Azure Lab/)
    expect(within(azure).getByText('Disabled')).toBeInTheDocument()
    expect(within(azure).queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument()
  })

  it('leads with the reason in a long provider error and keeps the rest a press away', async () => {
    const detail =
      'operation error STS: AssumeRole, StatusCode: 403, AccessDenied: not authorized to assume the role'
    mockAPI({
      sources: [buildSource({ lastSyncStatus: 'failed', lastSyncError: detail })],
      syncRuns: [],
    })
    const user = userEvent.setup()
    renderSources()

    const aws = await findSource(/AWS Platform/)
    expect(within(aws).getByText(/^Failed /)).toBeInTheDocument()
    const reason = aws.nextElementSibling as HTMLElement
    expect(
      within(reason).getByText('AccessDenied: not authorized to assume the role'),
    ).toBeInTheDocument()
    await user.click(within(reason).getByRole('button', { name: 'Show full message' }))
    expect(within(reason).getByText(detail)).toBeInTheDocument()
  })

  it('does not blame a source that has recovered for its last failed run', async () => {
    mockAPI({ syncRuns: [buildSyncRun({ status: 'failed', error: 'deadline exceeded' })] })
    renderSources()

    const sources = await screen.findByRole('table', { name: 'Cloud sources' })
    expect(within(sources).queryByText('deadline exceeded')).not.toBeInTheDocument()
    const runs = screen.getByRole('table', { name: 'Sync runs' })
    expect(within(runs).getByText('deadline exceeded')).toBeInTheDocument()
  })

  it('syncs stale sources automatically and states the cadence', async () => {
    const { state } = mockAPI()
    renderSources()

    await findSource(/AWS Platform/)
    await waitFor(() => expect(state.autoSyncCalls).toBe(1))
    expect(screen.getByText(/syncs automatically every 5 min/)).toBeInTheDocument()
  })

  it('queues a sync and refreshes the run list and the header readout', async () => {
    const { state } = mockAPI()
    const user = userEvent.setup()
    renderSources()

    const aws = await findSource(/AWS Platform/)
    await user.click(within(aws).getByRole('button', { name: 'Sync now' }))

    await waitFor(() => expect(state.syncedSources).toEqual(['aws-platform']))
    const runs = screen.getByRole('region', { name: 'Sync runs' })
    expect(await within(runs).findByText('Queued')).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: 'Sync status: Syncing AWS Platform' }),
    ).toBeInTheDocument()
  })

  it('reports a sync that could not be started', async () => {
    mockAPI({ syncError: 'a sync is already running for this source' })
    const user = userEvent.setup()
    renderSources()

    const aws = await findSource(/AWS Platform/)
    await user.click(within(aws).getByRole('button', { name: 'Sync now' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('a sync is already running')
  })

  it('explains where sources come from when there are none', async () => {
    mockAPI({ sources: [], syncRuns: [] })
    renderSources()

    expect(await screen.findByText('No cloud sources configured')).toBeInTheDocument()
  })

  it('shows one error, and no counts, when nothing could be loaded', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ error: 'database is unavailable' }, { status: 503 }),
    )
    renderSources()

    expect(await screen.findByRole('alert')).toHaveTextContent('Sources could not be loaded')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Cloud sources', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Sync runs' })).not.toBeInTheDocument()
  })
})
