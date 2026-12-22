import { describe, expect, it } from 'vitest'
import { sourceStanding } from './freshness'

const now = Date.parse('2026-09-24T12:00:00Z')
const interval = 5 * 60_000
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

describe('sourceStanding', () => {
  it.each([
    [true, 'succeeded', ago(2), 'ok'],
    // Two missed syncs plus a minute: 11 minutes at this interval.
    [true, 'succeeded', ago(11), 'ok'],
    [true, 'succeeded', ago(12), 'stale'],
    [true, 'running', ago(2), 'ok'],
    [true, 'running', ago(47), 'stale'],
    // A failure is the more useful thing to say than its age.
    [true, 'failed', ago(47), 'failed'],
    [true, 'failed', null, 'failed'],
    [true, '', null, 'never'],
    [false, 'failed', ago(2), 'disabled'],
  ])('enabled %s, last sync %s at %s → %s', (enabled, lastSyncStatus, lastSyncAt, expected) => {
    expect(sourceStanding({ enabled, lastSyncStatus, lastSyncAt }, interval, now)).toBe(expected)
  })
})
