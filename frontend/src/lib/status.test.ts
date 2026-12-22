import { describe, expect, it } from 'vitest'
import { buildTarget } from '../test/mock-api'
import {
  clusterStatus,
  compareTargets,
  rollupState,
  statusMeta,
  worstTarget,
  type StatusDomain,
  type StatusMeta,
} from './status'

describe('statusMeta', () => {
  const cases: [StatusDomain, string | null, Partial<StatusMeta>][] = [
    // Argo CD sync reads the same however the API spells it.
    ['sync', 'OutOfSync', { tone: 'warn', label: 'Out of Sync', inFlight: false }],
    ['sync', 'Out of Sync', { tone: 'warn', label: 'Out of Sync' }],
    ['sync', 'Synced', { tone: 'ok', label: 'Synced' }],
    ['sync', '', { tone: 'idle', label: 'Unknown' }],
    ['health', 'Healthy', { tone: 'ok', label: 'Healthy', icon: 'ok' }],
    ['health', 'Progressing', { tone: 'info', inFlight: true, icon: 'progress' }],
    ['health', 'Suspended', { tone: 'idle', icon: 'paused' }],
    ['health', 'Degraded', { tone: 'err' }],
    ['health', 'Missing', { tone: 'err' }],
    ['lifecycle', 'healthy', { tone: 'ok', label: 'Healthy' }],
    ['lifecycle', 'creating', { tone: 'info', inFlight: true }],
    ['lifecycle', 'partial', { tone: 'warn', label: 'Partial' }],
    ['lifecycle', 'failed', { tone: 'err' }],
    ['lifecycle', 'offboarded', { tone: 'idle', icon: 'removed' }],
    // "running" is settled for a cluster and in flight for a sync run.
    ['cluster', 'RUNNING', { tone: 'ok', label: 'Running', inFlight: false }],
    ['run', 'running', { tone: 'info', label: 'Running', inFlight: true }],
    ['cluster', 'active', { tone: 'ok', label: 'Active' }],
    ['cluster', 'stale', { tone: 'warn' }],
    ['cluster', 'deleting', { tone: 'warn', inFlight: true }],
    ['cluster', 'removed', { tone: 'idle', icon: 'removed' }],
    ['run', 'queued', { tone: 'info', inFlight: true }],
    ['run', 'succeeded', { tone: 'ok' }],
    ['operation', 'Terminating', { tone: 'warn', inFlight: true }],
    ['operation', 'Error', { tone: 'err' }],
    // Unknown values stay visible in their own words, neutrally.
    ['cluster', 'Hibernating', { tone: 'idle', label: 'Hibernating', inFlight: false }],
    ['run', null, { tone: 'idle', label: 'Unknown' }],
  ]

  it.each(cases)('%s %j', (domain, value, expected) => {
    expect(statusMeta(domain, value)).toMatchObject(expected)
  })
})

describe('clusterStatus', () => {
  it.each([
    ['ACTIVE', null, 'active'],
    ['RUNNING', null, 'active'],
    ['succeeded', null, 'active'],
    ['UPDATING', null, 'updating'],
    ['RECONCILING', null, 'reconciling'],
    ['provisioning', null, 'provisioning'],
    ['degraded', null, 'degraded'],
    ['FAILED', null, 'failed'],
    ['STATUS_UNSPECIFIED', null, 'unknown'],
    ['', null, 'unknown'],
    ['ACTIVE', '2026-09-01T00:00:00Z', 'removed'],
  ])('reads %s (removed %s) as %s', (status, removedAt, expected) => {
    expect(clusterStatus({ status, removedAt })).toBe(expected)
  })

  it('never shows a healthy cluster as in flight', () => {
    const status = clusterStatus({ status: 'RUNNING', removedAt: null })
    expect(statusMeta('cluster', status)).toMatchObject({ tone: 'ok', inFlight: false })
  })

  it.each(['failed', 'error', 'degraded', 'canceled'])('colours %s as an error', (status) => {
    expect(statusMeta('cluster', status).tone).toBe('err')
  })
})

describe('ranking targets', () => {
  const target = (clusterName: string, healthStatus: string, syncStatus = 'Synced', status = '') =>
    buildTarget({
      id: clusterName,
      clusterName,
      healthStatus,
      syncStatus,
      status: (status || 'healthy') as 'healthy',
    })

  it('orders by lifecycle failure, then health, then sync, then name', () => {
    const targets = [
      target('i-healthy-b', 'Healthy'),
      target('h-healthy-a', 'Healthy'),
      target('g-sync-unknown', 'Healthy', 'Unknown'),
      target('f-drifted', 'Healthy', 'OutOfSync'),
      target('e-suspended', 'Suspended'),
      target('d-progressing', 'Progressing'),
      target('c-missing', 'Missing'),
      target('b-degraded', 'Degraded'),
      target('a-unknown', 'Unknown'),
      target('z-failed', 'Healthy', 'Synced', 'failed'),
    ]
    expect([...targets].sort(compareTargets).map((item) => item.clusterName)).toEqual([
      'z-failed',
      'a-unknown',
      'b-degraded',
      'c-missing',
      'd-progressing',
      'e-suspended',
      'f-drifted',
      'g-sync-unknown',
      'h-healthy-a',
      'i-healthy-b',
    ])
    expect(worstTarget(targets)?.clusterName).toBe('z-failed')
    expect(worstTarget([])).toBeUndefined()
  })

  it('rolls health and sync up independently', () => {
    // The degraded target is synced and the drifted one is healthy; the
    // release is both degraded and drifted.
    expect(
      rollupState([target('a', 'Healthy', 'OutOfSync'), target('b', 'Degraded', 'Synced')]),
    ).toEqual({ syncStatus: 'OutOfSync', healthStatus: 'Degraded' })
    expect(rollupState([])).toEqual({ syncStatus: '', healthStatus: '' })
  })
})
