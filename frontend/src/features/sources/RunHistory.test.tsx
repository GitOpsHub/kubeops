import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildSyncRun, mockAPI } from '../../test/mock-api'
import { renderApp } from '../../test/render'
import { RunHistory } from './RunHistory'
import { formatDuration, runDurationMs, runsBySource } from './run-format'

const start = '2026-09-01T10:00:00.000Z'

function at(offsetMs: number) {
  return new Date(new Date(start).getTime() + offsetMs).toISOString()
}

function runRequests(fetchMock: ReturnType<typeof mockAPI>['fetchMock']) {
  return fetchMock.mock.calls
    .map(([request]) => new URL(String(request), 'http://localhost'))
    .filter((url) => url.pathname.endsWith('/sync-runs'))
    .map((url) => url.searchParams)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('run durations', () => {
  it.each([
    [null, '—'],
    [0, '0ms'],
    [840, '840ms'],
    [4_240, '4.2s'],
    [42_400, '42s'],
    [192_000, '3m 12s'],
    [3_840_000, '1h 04m'],
  ])('formats %s ms as %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected)
  })

  it.each([
    ['a queued run', { startedAt: null, completedAt: null }, null],
    ['a finished run', { startedAt: start, completedAt: at(4_200) }, 4_200],
    ['a running run, against now', { startedAt: start, completedAt: null }, 9_000],
    ['garbled timestamps', { startedAt: 'nope', completedAt: at(1) }, null],
  ])('measures %s', (_, times, expected) => {
    expect(runDurationMs(buildSyncRun(times), new Date(at(9_000)).getTime())).toBe(expected)
  })

  it('caps the runs kept per source', () => {
    const runs = [
      buildSyncRun({ id: '1', sourceId: 'a' }),
      buildSyncRun({ id: '2', sourceId: 'b' }),
      buildSyncRun({ id: '3', sourceId: 'a' }),
      buildSyncRun({ id: '4', sourceId: 'a' }),
    ]
    const grouped = runsBySource(runs, 2)
    expect(grouped.get('a')?.map((run) => run.id)).toEqual(['1', '3'])
    expect(grouped.get('b')?.map((run) => run.id)).toEqual(['2'])
  })
})

describe('RunHistory', () => {
  it('draws newest on the right and names the tally', () => {
    const { container } = render(
      <RunHistory
        label="Recent runs for AWS"
        slots={5}
        runs={[
          buildSyncRun({ id: 'new', status: 'running' }),
          buildSyncRun({ id: 'mid', status: 'failed' }),
          buildSyncRun({ id: 'old', status: 'succeeded' }),
        ]}
      />,
    )
    expect(
      screen.getByRole('img', {
        name: 'Recent runs for AWS: last 3 runs, 1 succeeded, 1 failed, 1 running',
      }),
    ).toBeInTheDocument()
    const cells = [...container.querySelectorAll('.status-cell')]
    expect(cells.map((cell) => cell.getAttribute('data-tone'))).toEqual(['ok', 'err', 'info'])
    expect(cells[1]).toHaveAttribute('title', expect.stringMatching(/^Failed, Scheduled, /))
  })

  it('says so when a source has no runs to show', () => {
    render(<RunHistory label="Recent runs for GCP" runs={[]} />)
    expect(screen.getByText('No recent runs')).toBeInTheDocument()
  })
})

describe('sync runs table', () => {
  it('shows each run’s counts and how long it took', async () => {
    mockAPI({
      syncRuns: [
        buildSyncRun({
          id: 'run-a',
          discoveredCount: 7,
          changedCount: 2,
          removedCount: 1,
          startedAt: start,
          completedAt: at(4_200),
        }),
      ],
    })
    renderApp('/sources')

    const table = await screen.findByRole('table', { name: 'Sync runs' })
    const row = within(table).getAllByRole('row')[1]
    expect(within(row).getByRole('rowheader')).toHaveTextContent('AWS Platform')
    const cells = within(row).getAllByRole('cell')
    expect(cells.map((cell) => cell.textContent).slice(0, 6)).toEqual([
      'Succeeded',
      'Scheduled',
      '7',
      '2',
      '1',
      '4.2s',
    ])
  })

  it('filters runs by the source in the URL and highlights that source', async () => {
    const { fetchMock } = mockAPI({
      syncRuns: [
        buildSyncRun({ id: 'aws-run' }),
        buildSyncRun({
          id: 'gcp-run',
          sourceId: 'gcp-platform',
          sourceName: 'Google Cloud Platform',
          provider: 'gcp',
        }),
      ],
    })
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    renderApp('/sources?source=gcp-platform')

    const table = await screen.findByRole('table', { name: 'Sync runs' })
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).getByText('Google Cloud Platform')).toBeInTheDocument()
    expect(
      runRequests(fetchMock).some(
        (params) => params.get('sourceId') === 'gcp-platform' && params.get('limit') === '25',
      ),
    ).toBe(true)
    expect(
      await screen.findByRole('button', { name: /^Source Google Cloud Platform/ }),
    ).toBeInTheDocument()
    const sources = screen.getByRole('table', { name: 'Cloud sources' })
    const link = within(sources).getByRole('link', { name: 'Google Cloud Platform' })
    expect(link).toHaveAttribute('aria-current', 'true')
    expect(link.closest('tr')).toHaveClass('is-selected')
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView.mock.contexts[0] as HTMLElement).toContainElement(link)
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('switches the source filter from a source’s name and from the menu', async () => {
    const { fetchMock } = mockAPI()
    const user = userEvent.setup()
    renderApp('/sources')

    const azure = await screen.findByRole('link', { name: 'Azure Platform' })
    await user.click(azure)
    await waitFor(() =>
      expect(runRequests(fetchMock).at(-1)?.get('sourceId')).toBe('azure-platform'),
    )
    expect(azure).toHaveAttribute('aria-current', 'true')
    expect(await screen.findByText('No runs for this source yet')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Source Azure Platform/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'All sources' }))
    await waitFor(() => expect(runRequests(fetchMock).at(-1)?.has('sourceId')).toBe(false))
    expect(await screen.findByRole('table', { name: 'Sync runs' })).toBeInTheDocument()
  })

  it('loads more runs in pages of 25 until the API has no more', async () => {
    const { fetchMock } = mockAPI({
      syncRuns: Array.from({ length: 60 }, (_, index) => buildSyncRun({ id: `run-${index}` })),
    })
    const user = userEvent.setup()
    renderApp('/sources')

    expect(await screen.findByText('Showing 25 runs')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Showing 50 runs')).toBeInTheDocument()
    expect(runRequests(fetchMock).some((params) => params.get('limit') === '50')).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Showing 60 runs')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('says a count is not reported, rather than 0, for a run that found nothing out', async () => {
    mockAPI({
      syncRuns: [buildSyncRun({ status: 'failed', discoveredCount: 0, error: 'no access' })],
    })
    renderApp('/sources')

    const table = await screen.findByRole('table', { name: 'Sync runs' })
    expect(within(table).getAllByText('Not reported')).toHaveLength(3)
    expect(within(table).queryByText('0')).not.toBeInTheDocument()
    expect(within(table).getByText('no access')).toBeInTheDocument()
  })
})
