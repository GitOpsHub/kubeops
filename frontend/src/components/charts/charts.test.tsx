import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { axe } from 'vitest-axe'
import { RunBars } from './RunBars'
import { StackedBar } from './StackedBar'
import { TimeSeries, type TimeSeriesSeries } from './TimeSeries'

function renderInRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

/** Every path and coordinate attribute, to prove no NaN reached the SVG. */
function geometry(container: HTMLElement) {
  return [...container.querySelectorAll('path, circle, rect, line, text')]
    .flatMap((element) =>
      ['d', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'width', 'height'].map((name) =>
        element.getAttribute(name),
      ),
    )
    .filter((value): value is string => value !== null)
    .join(' ')
}

describe('StackedBar', () => {
  const segments = [
    { id: 'healthy', label: 'Healthy', value: 3, tone: 'ok' as const, href: '/a?status=healthy' },
    { id: 'failed', label: 'Failed', value: 1, tone: 'err' as const },
    { id: 'partial', label: 'Partial', value: 0, tone: 'warn' as const },
  ]

  it('lists and draws only the segments that have a value', async () => {
    const { container } = renderInRouter(<StackedBar segments={segments} label="Releases" />)
    const figure = screen.getByRole('figure', { name: 'Releases' })
    expect(within(figure).getByRole('link', { name: /Healthy/ })).toHaveAttribute(
      'href',
      '/a?status=healthy',
    )
    expect(within(figure).getAllByRole('listitem')).toHaveLength(2)
    expect(within(figure).queryByText('Partial')).not.toBeInTheDocument()
    expect(container.querySelectorAll('.stacked-bar-segment')).toHaveLength(2)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('says so when there is nothing to split', () => {
    renderInRouter(<StackedBar segments={[segments[2]]} label="Releases" />)
    expect(screen.getByRole('figure', { name: 'Releases' })).toHaveTextContent('None')
  })

  it('shows the hovered segment in a tooltip', () => {
    const { container } = renderInRouter(<StackedBar segments={segments} label="Releases" />)
    fireEvent.pointerEnter(container.querySelectorAll('.stacked-bar-segment')[1])
    expect(container.querySelector('.chart-tooltip')).toHaveTextContent('1Failed · 25%')
  })

  it('draws healthy pale only when asked, and leaves trouble and the legend alone', () => {
    const fills = (quietOk?: boolean) => {
      const { container, unmount } = renderInRouter(
        <StackedBar segments={segments} label="Releases" quietOk={quietOk} />,
      )
      const drawn = [...container.querySelectorAll<HTMLElement>('.stacked-bar-segment')]
      const colours = drawn.map((segment) => segment.style.background)
      expect(container.querySelector('.chart-legend [data-tone="ok"]')).toBeInTheDocument()
      unmount()
      return colours
    }
    expect(fills()).toEqual(['var(--ok-solid)', 'var(--err-solid)'])
    expect(fills(true)).toEqual(['var(--ok-border)', 'var(--err-solid)'])
  })

  it('stays out of the accessibility tree when decorative', () => {
    const { container } = renderInRouter(
      <StackedBar segments={segments} label="Releases" decorative />,
    )
    expect(screen.queryByRole('figure')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('TimeSeries', () => {
  const days = ['2026-09-21', '2026-09-22', '2026-09-23']
  const series: TimeSeriesSeries[] = [
    {
      id: 'ok',
      label: 'Succeeded',
      kind: 'bar',
      tone: 'ok',
      points: days.map((x, index) => ({ x, y: [4, 0, 6][index] })),
    },
    {
      id: 'err',
      label: 'Failed',
      kind: 'bar',
      tone: 'err',
      points: days.map((x, index) => ({ x, y: [1, 0, null][index] })),
    },
    {
      id: 'p50',
      label: 'Median',
      kind: 'line',
      tone: 'chart-1',
      points: days.map((x, index) => ({ x, y: [null, 2, 3][index] })),
    },
  ]

  it('carries every value in a hidden table', () => {
    const { container } = render(<TimeSeries series={series} height={160} label="Runs per day" />)
    const table = screen.getByRole('table', { name: 'Runs per day' })
    const rows = within(table).getAllByRole('row')
    expect(rows[0]).toHaveTextContent('DateSucceededFailedMedian')
    expect(rows[1]).toHaveTextContent('Sep 2141—')
    expect(rows[3]).toHaveTextContent('Sep 236—3')
    expect(geometry(container)).not.toMatch(/NaN|Infinity/)
  })

  it('moves a crosshair and tooltip with the arrow keys', async () => {
    const user = userEvent.setup()
    const { container } = render(<TimeSeries series={series} height={160} label="Runs per day" />)
    const points = screen.getAllByRole('img')
    expect(points).toHaveLength(3)
    expect(points[0]).toHaveAccessibleName('Sep 21: Succeeded 4, Failed 1, Median no data')

    await user.tab()
    expect(points[0]).toHaveFocus()
    expect(container.querySelector('.chart-crosshair')).toBeInTheDocument()
    await user.keyboard('{ArrowRight}')
    expect(points[1]).toHaveFocus()
    expect(container.querySelector('.chart-tooltip')).toHaveTextContent('Sep 22')
    await user.keyboard('{End}')
    expect(points[2]).toHaveFocus()
    // Only one point is a tab stop, so the chart costs one Tab, not fourteen.
    expect(points.filter((point) => point.getAttribute('tabindex') === '0')).toHaveLength(1)
  })

  it('dashes a line series and its legend key when asked', () => {
    const tail = {
      id: 'p95',
      label: 'Slowest 5%',
      kind: 'line' as const,
      tone: 'chart-2' as const,
      dashed: true,
      points: days.map((x) => ({ x, y: 5 })),
    }
    const { container } = render(
      <TimeSeries series={[...series, tail]} height={160} label="Runs per day" />,
    )
    const lines = container.querySelectorAll('.time-series-line')
    expect(lines).toHaveLength(2)
    expect(lines[0]).not.toHaveClass('is-dashed')
    expect(lines[1]).toHaveClass('is-dashed')
    const keys = container.querySelectorAll<HTMLElement>('.chart-legend .chart-key--line')
    expect(keys[1].style.background).toContain('repeating-linear-gradient')
  })

  it('says so when no series has a value', () => {
    const { container } = render(
      <TimeSeries
        series={[
          {
            id: 'a',
            label: 'A',
            kind: 'line',
            tone: 'chart-1',
            points: [{ x: '2026-09-21', y: null }],
          },
        ]}
        height={120}
        label="Durations"
        emptyLabel="Nothing to time"
      />,
    )
    expect(screen.getByRole('figure', { name: 'Durations' })).toHaveTextContent('Nothing to time')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('never animates, so a poll does not replay anything', () => {
    const { container } = render(<TimeSeries series={series} height={160} label="Runs per day" />)
    expect(container.querySelector('.is-entering, clipPath')).toBeNull()
  })
})

describe('RunBars', () => {
  const day = (date: string, succeeded: number, failed: number) => ({
    date,
    succeeded,
    failed,
    p50Ms: null,
    p95Ms: null,
  })
  const days = [day('2026-09-21', 4, 0), day('2026-09-22', 0, 0), day('2026-09-23', 6, 2)]

  it('prints the failures, leaves a day without runs empty, and tables every value', async () => {
    const { container } = render(<RunBars days={days} />)
    const figure = screen.getByRole('figure', { name: 'Sync runs per day' })
    const table = within(figure).getByRole('table')
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['DateSucceededFailed', 'Sep 2140', 'Sep 2200', 'Sep 2362'])
    // Hiding the table element itself leaves its full height on the page.
    expect(table).not.toHaveClass('sr-only')
    expect(table.parentElement).toHaveClass('sr-only')
    const drawn = container.querySelectorAll('.run-bars-day')
    expect(drawn).toHaveLength(3)
    expect(drawn[0].querySelector('.run-bars-count')).toBeNull()
    expect(drawn[1].querySelector('.run-bars-bar')).toBeNull()
    expect(drawn[2].querySelector('.run-bars-count')).toHaveTextContent('2')
    expect(await axe(container)).toHaveNoViolations()
  })

  it('says so when no day has a run', () => {
    render(<RunBars days={[day('2026-09-21', 0, 0)]} />)
    expect(screen.getByRole('figure')).toHaveTextContent('No sync runs in this period')
  })
})
