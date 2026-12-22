import { Link } from 'react-router-dom'
import type { Overview } from '../../api/overview'
import { RunBars } from '../../components/charts/RunBars'
import { TimeSeries } from '../../components/charts/TimeSeries'
import { Section } from '../../components/ui/Section'
import { Skeleton } from '../../components/ui/Skeleton'
import { formatDuration } from '../sources/run-format'
import { runsSummary } from './overview-metrics'

const chartHeight = 144
// The line chart's legend sits above its plot; this lines the two bases up.
const barsHeight = 154

/** How cloud source syncs have gone over the last 14 days. */
export function DiscoverySection({ runs }: { runs: Overview['syncRuns'] | undefined }) {
  return (
    <Section
      title="Discovery"
      meta={runs && runsSummary(runs.last24h)}
      actions={<Link to="/sources">All runs</Link>}
      flush
    >
      <div className="overview-columns">
        <div>
          <h3>Runs per day</h3>
          {!runs ? (
            <Skeleton height={chartHeight} />
          ) : (
            <RunBars days={runs.series14d} height={barsHeight} />
          )}
        </div>
        <div>
          <h3>Run duration</h3>
          {!runs ? (
            <Skeleton height={chartHeight} />
          ) : (
            <TimeSeries
              label="Sync run duration per day"
              height={chartHeight}
              yFormat={(ms) => (ms === 0 ? '0' : formatDuration(ms).replace('.0s', 's'))}
              emptyLabel="No completed runs to time yet"
              series={[
                {
                  id: 'p50',
                  label: 'Median (p50)',
                  kind: 'line',
                  tone: 'chart-1',
                  points: runs.series14d.map((day) => ({ x: day.date, y: day.p50Ms })),
                },
                {
                  id: 'p95',
                  label: 'Slowest 5% (p95)',
                  kind: 'line',
                  // Dashed as well as lighter: the tail is read against the
                  // median, so the two must not blur.
                  tone: 'chart-2',
                  dashed: true,
                  points: runs.series14d.map((day) => ({ x: day.date, y: day.p95Ms })),
                },
              ]}
            />
          )}
        </div>
      </div>
    </Section>
  )
}
