import { describe, expect, it } from 'vitest'
import { syncLinkState } from './sync-link'

describe('syncLinkState', () => {
  it.each([
    ['Synced', 'Healthy', false, 'synced', 'Healthy, synced', '', 'ok'],
    ['Synced', 'Degraded', false, 'synced', 'Degraded, synced', 'Degraded', 'err'],
    ['OutOfSync', 'Healthy', false, 'drifted', 'Healthy, out of sync', 'Out of sync', 'warn'],
    [
      'OutOfSync',
      'Degraded',
      false,
      'drifted',
      'Degraded, out of sync',
      'Degraded, out of sync',
      'err',
    ],
    ['OutOfSync', 'Healthy', true, 'syncing', 'Healthy, syncing', 'Syncing', 'info'],
    ['Synced', 'Progressing', false, 'synced', 'Progressing, synced', 'Progressing', 'info'],
    ['', '', false, 'unknown', 'Health and sync unknown', 'Unknown', 'idle'],
    ['Unknown', 'Healthy', false, 'unknown', 'Healthy, sync unknown', 'Sync unknown', 'idle'],
    ['Synced', 'Unknown', false, 'synced', 'Health unknown, synced', 'Health unknown', 'idle'],
  ])('sync %s, health %s, running %s', (sync, health, running, line, all, problems, tone) => {
    expect(syncLinkState(sync, health, running)).toMatchObject({ line, all, problems, tone })
  })
})
