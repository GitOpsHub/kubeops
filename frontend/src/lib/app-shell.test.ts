import { describe, expect, it } from 'vitest'
import { buildSyncRun } from '../test/mock-api'
import { syncReadout } from './app-shell'

const now = Date.parse('2026-09-24T12:00:00Z')
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const run = (source: string, status: 'queued' | 'running' | 'succeeded' | 'failed', minutes = 2) =>
  buildSyncRun({
    id: `${source}-${status}-${minutes}`,
    sourceId: source,
    sourceName: source,
    status,
    queuedAt: at(minutes),
    completedAt: status === 'queued' || status === 'running' ? null : at(minutes),
  })
const idle = { loading: false, unavailable: false, syncing: false }

describe('syncReadout', () => {
  it.each([
    ['the last success', [run('aws', 'succeeded')], idle, 'Synced 2m ago', 'ok'],
    [
      'a failure over a sync that is running elsewhere',
      [run('gcp', 'running', 0), run('aws', 'failed', 3)],
      idle,
      'aws failed 3m ago',
      'err',
    ],
    [
      'a source that has since recovered',
      [run('aws', 'succeeded', 1), run('aws', 'failed', 6)],
      idle,
      'Synced 1m ago',
      'ok',
    ],
    [
      'a retry of a failed source',
      [run('aws', 'running', 0), run('aws', 'failed', 6)],
      idle,
      'Syncing aws',
      'info',
    ],
    [
      'several failures',
      [run('aws', 'failed', 3), run('gcp', 'failed', 9)],
      idle,
      '2 sources failed, latest 3m ago',
      'err',
    ],
    ['an automatic refresh', [], { ...idle, syncing: true }, 'Syncing sources', 'info'],
    ['a first load', [], { ...idle, loading: true }, 'Checking sync status', 'idle'],
    ['a fleet that has never synced', [], idle, 'No sync yet', 'idle'],
    [
      'a failed request, whatever was loaded before',
      [run('aws', 'succeeded')],
      { ...idle, unavailable: true },
      'Sync status unavailable',
      'idle',
    ],
  ])('reports %s', (_, runs, state, text, tone) => {
    expect(syncReadout(runs, state, now)).toMatchObject({ text, tone })
  })
})
