import { describe, expect, it } from 'vitest'
import { buildCluster, buildSource } from '../../test/mock-api'
import { fleetRows, fleetSummary } from './fleet-map'

const now = new Date('2026-09-24T12:00:00Z').getTime()
const interval = 5 * 60_000
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

const fresh = buildSource({ id: 'fresh', name: 'Fresh', lastSyncAt: minutesAgo(2) })
const failed = buildSource({
  id: 'failed',
  name: 'Failed',
  lastSyncStatus: 'failed',
  lastSyncAt: minutesAgo(3),
})
const stale = buildSource({ id: 'stale', name: 'Stale', lastSyncAt: minutesAgo(47) })
const never = buildSource({ id: 'never', name: 'Never', lastSyncStatus: '', lastSyncAt: null })
const disabled = buildSource({ id: 'disabled', enabled: false })

describe('fleet map', () => {
  it('puts failing sources first, leaves out disabled ones, and says how each stands', () => {
    const rows = fleetRows([fresh, never, disabled, stale, failed], [], interval, now)
    expect(rows.map((row) => [row.name, row.note])).toEqual([
      ['Failed', 'Last sync failed'],
      ['Stale', '47m old'],
      ['Never', 'Not synced yet'],
      ['Fresh', 'EKS, synced 2m ago'],
    ])
  })

  it('draws a live square per cluster and links it to its drawer', () => {
    const [row] = fleetRows(
      [fresh],
      [
        buildCluster('degraded', { id: 'a b', name: 'payments-pci', sourceId: 'fresh' }),
        buildCluster('active', { id: 'gone', sourceId: 'fresh', removedAt: minutesAgo(1) }),
        buildCluster('active', { id: 'other', sourceId: 'elsewhere' }),
      ],
      interval,
      now,
    )
    expect(row.cells).toEqual([
      {
        id: 'a b',
        tone: 'err',
        inFlight: false,
        stale: false,
        title: 'payments-pci, Degraded',
        to: '/clusters?cluster=a%20b',
      },
    ])
  })

  it.each([failed, stale])('dates the squares of a source that is $id', (source) => {
    const [row] = fleetRows(
      [source],
      [buildCluster('active', { name: 'west', sourceId: source.id, lastSeenAt: minutesAgo(300) })],
      interval,
      now,
    )
    expect(row.cells[0]).toMatchObject({ stale: true, title: 'west, Active as of 5h ago' })
  })

  it.each([
    [14, [11, 14], '14 clusters, 3 more than 14 days ago'],
    [1, [2, 1], '1 cluster, 1 fewer than 14 days ago'],
    [6, [6, 6], '6 clusters'],
    [6, [], '6 clusters'],
  ])('summarises a fleet of %i against %o', (total, series, expected) => {
    expect(
      fleetSummary(
        total,
        series.map((value) => ({ total: value })),
      ),
    ).toBe(expected)
  })
})
