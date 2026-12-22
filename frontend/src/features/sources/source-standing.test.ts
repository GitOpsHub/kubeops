import { describe, expect, it } from 'vitest'
import { buildSource, buildSyncRun } from '../../test/mock-api'
import {
  countBehind,
  lastSyncLabel,
  rankSources,
  regionNames,
  sourceError,
} from './source-standing'

const now = new Date('2026-09-24T12:00:00Z').getTime()
const interval = 5 * 60_000
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

const ok = buildSource({ id: 'ok', lastSyncAt: minutesAgo(2) })
const failed = buildSource({ id: 'failed', lastSyncStatus: 'failed', lastSyncAt: minutesAgo(3) })
const stale = buildSource({ id: 'stale', lastSyncAt: minutesAgo(47) })
const never = buildSource({ id: 'never', lastSyncStatus: '', lastSyncAt: null })
const disabled = buildSource({ id: 'disabled', enabled: false, lastSyncStatus: 'failed' })
const all = [disabled, ok, never, stale, failed]

describe('source standing', () => {
  it('ranks sources worst first, with disabled ones last', () => {
    expect(rankSources(all, interval, now).map(({ source }) => source.id)).toEqual([
      'failed',
      'stale',
      'never',
      'ok',
      'disabled',
    ])
  })

  it('counts the sources whose clusters may be out of date', () => {
    expect(countBehind(all, interval, now)).toBe(3)
  })

  it('says what happened last', () => {
    expect([ok, failed, never].map((source) => lastSyncLabel(source, now))).toEqual([
      'Synced 2m ago',
      'Failed 3m ago',
      'Never synced',
    ])
  })

  it('explains a failing source from its own record, then from its newest run', () => {
    const run = buildSyncRun({ status: 'failed', error: 'from the run' })
    expect(sourceError({ ...failed, lastSyncError: 'its own' }, run)).toBe('its own')
    expect(sourceError({ ...failed, lastSyncError: '' }, run)).toBe('from the run')
    expect(sourceError({ ...failed, lastSyncError: '' }, undefined)).toBe('')
    expect(sourceError({ ...ok, lastSyncError: '' }, run)).toBe('')
    expect(sourceError({ ...disabled, lastSyncError: 'old' }, run)).toBe('')
  })

  it.each([
    [['*'], ['All regions']],
    [['-'], ['All regions']],
    [
      ['us-east-1', 'eu-west-1'],
      ['us-east-1', 'eu-west-1'],
    ],
    [[], []],
  ])('names regions %o', (regions, expected) => {
    expect(regionNames(regions)).toEqual(expected)
  })
})
