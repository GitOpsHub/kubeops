import { describe, expect, it } from 'vitest'
import type { AttentionItem } from '../../api/overview'
import {
  attentionReason,
  providerCounts,
  runsSummary,
  statusSegments,
  worstFirst,
} from './overview-metrics'

function item(kind: AttentionItem['kind'], name: string, status: string, message = '') {
  return { kind, id: name, name, status, message, href: '/' }
}

describe('overview metrics', () => {
  it('keeps status segments in a fixed order, appends unknown states, and drops zeros', () => {
    const segments = statusSegments('health', { Missing: 1, Healthy: 4, Weird: 2, Degraded: 0 }, [
      'Healthy',
      'Degraded',
      'Missing',
    ])
    expect(segments.map((segment) => [segment.id, segment.label, segment.value])).toEqual([
      ['Healthy', 'Healthy', 4],
      ['Missing', 'Missing', 1],
      ['Weird', 'Weird', 2],
    ])
    expect(segments[0].tone).toBe('ok')
  })

  it('never turns a missing count into NaN', () => {
    expect(statusSegments('sync', undefined, ['Synced'])).toEqual([])
    expect(statusSegments('sync', { Synced: Number.NaN, OutOfSync: 1 }, ['Synced'])).toMatchObject([
      { label: 'Out of sync', value: 1 },
    ])
  })

  it('lists providers in display order and folds unknown ones into Other', () => {
    expect(
      providerCounts({ gcp: 2, aws: 1, openshift: 4 }).map((entry) => [entry.label, entry.value]),
    ).toEqual([
      ['EKS', 1],
      ['GKE', 2],
      ['Other', 4],
    ])
  })

  it.each([
    [
      { succeeded: 10, failed: 4, running: 1 },
      '10 of 14 runs succeeded in the last 24 h, 1 running',
    ],
    [{ succeeded: 1, failed: 0, running: 0 }, '1 of 1 run succeeded in the last 24 h'],
    [{ succeeded: 0, failed: 0, running: 2 }, 'No runs finished in the last 24 h, 2 running'],
    [{ succeeded: 0, failed: 0, running: 0 }, 'No runs finished in the last 24 h'],
  ])('summarises %o', (last24h, expected) => {
    expect(runsSummary(last24h)).toBe(expected)
  })

  it('puts errors above warnings and otherwise keeps the order given', () => {
    const items = [
      item('application', 'b-failed', 'failed'),
      item('application', 'a-partial', 'partial'),
      item('cluster', 'degraded', 'degraded'),
      item('source', 'stale', 'stale'),
      item('application', 'z-failed', 'failed'),
    ]
    expect(worstFirst(items).map(({ name }) => name)).toEqual([
      'b-failed',
      'degraded',
      'z-failed',
      'a-partial',
      'stale',
    ])
  })

  it.each([
    [item('application', 'a', 'failed', 'ImagePullBackOff'), 'ImagePullBackOff'],
    [item('application', 'a', 'failed'), 'Every target failed; no message was reported'],
    [item('source', 'a', 'failed', ' '), 'The last sync failed; no message was reported'],
    [item('cluster', 'a', 'degraded'), 'Reported as degraded, with no message'],
  ])('always gives a reason: %o', (entry, expected) => {
    expect(attentionReason(entry)).toBe(expected)
  })
})
