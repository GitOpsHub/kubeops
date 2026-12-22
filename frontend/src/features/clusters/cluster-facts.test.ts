import { describe, expect, it } from 'vitest'
import type { ClusterDetails } from '../../api/inventory'
import { metadataFacts, reportedNetworking } from './cluster-facts'
import { inventorySummary } from './cluster-filters'

describe('cluster facts', () => {
  it('leaves out networking the provider did not report, and counts it', () => {
    const details = {
      networking: {
        gcp: { network: 'vpc', podCidrs: ['10.0.0.0/14', '10.4.0.0/14'], privateNodes: false },
      },
    } as unknown as ClusterDetails
    const { reported, missing } = reportedNetworking(details)
    expect(reported).toEqual([
      { label: 'Network', value: 'vpc', isId: true },
      { label: 'Pod CIDRs', value: '10.0.0.0/14, 10.4.0.0/14', isId: true },
      { label: 'Private nodes', value: 'Disabled', isId: false },
    ])
    expect(missing).toBe(6)
  })

  it('has nothing to say when the provider sent no networking', () => {
    const details = { networking: {} } as ClusterDetails
    expect(reportedNetworking(details)).toEqual({ reported: [], missing: 0 })
  })

  it('prints metadata of any shape', () => {
    expect(metadataFacts({ tier: 'STANDARD', count: 0, tags: { a: 1 }, none: null })).toEqual([
      { label: 'tier', value: 'STANDARD' },
      { label: 'count', value: '0' },
      { label: 'tags', value: '{"a":1}' },
      { label: 'none', value: '' },
    ])
    expect(metadataFacts(null)).toEqual([])
  })
})

describe('inventorySummary', () => {
  it.each([
    [14, 14, false, false, '14 clusters'],
    [4, 14, true, false, '4 of 14 clusters'],
    // Removed clusters are not part of the live fleet.
    [15, 14, true, true, '15 clusters'],
    [1, 1, false, false, '1 cluster'],
  ])('%i of %i (filtered %s, removed %s)', (total, fleet, filtered, removed, expected) => {
    expect(inventorySummary(total, fleet, filtered, removed)).toBe(expected)
  })
})
