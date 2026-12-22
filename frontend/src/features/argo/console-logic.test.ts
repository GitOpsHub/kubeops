import { describe, expect, it } from 'vitest'
import type { ArgoOperation, ArgoOperationResource } from '../../api/argo'
import { buildEvent, buildOperation, buildRevision } from '../../test/mock-api'
import { filterEvents, groupEvents, splitEvents } from './events'
import {
  currentPhaseLabel,
  deriveOperationSteps,
  formatElapsed,
  operationCount,
  operationOutcome,
  operationProgressText,
} from './operation-phases'
import { commitForDeploy, deployState } from './revision-history'
import { describeSync, syncActionLabel } from './sync-summary'
import { diffStats, toDiffLines, unifiedDiff, unifiedValuesDiff } from './values-diff'

function hook(type: string, phase: string): ArgoOperationResource {
  return {
    group: 'batch',
    version: 'v1',
    kind: 'Job',
    namespace: 'payments',
    name: `${type.toLowerCase()}-job`,
    status: phase === 'Failed' ? 'SyncFailed' : 'Synced',
    hookType: type,
    hookPhase: phase,
    syncPhase: type,
  }
}

const applied: ArgoOperationResource = {
  group: 'apps',
  version: 'v1',
  kind: 'Deployment',
  namespace: 'payments',
  name: 'payments-api',
  status: 'Synced',
  syncPhase: 'Sync',
}

function states(operation: ArgoOperation) {
  return deriveOperationSteps(operation).map((step) => `${step.label}:${step.state}`)
}

describe('deriveOperationSteps', () => {
  it.each([
    [
      'queued before any resource is applied',
      buildOperation({ phase: 'Running', resources: [] }),
      [
        'Queued:current',
        'PreSync:upcoming',
        'Sync:upcoming',
        'PostSync:upcoming',
        'Complete:upcoming',
      ],
    ],
    [
      'in a PreSync hook',
      buildOperation({ phase: 'Running', resources: [hook('PreSync', 'Running')] }),
      [
        'Queued:complete',
        'PreSync:current',
        'Sync:upcoming',
        'PostSync:upcoming',
        'Complete:upcoming',
      ],
    ],
    [
      'applying, with no PreSync hooks',
      buildOperation({ phase: 'Running', resources: [applied] }),
      [
        'Queued:complete',
        'PreSync:skipped',
        'Sync:current',
        'PostSync:upcoming',
        'Complete:upcoming',
      ],
    ],
    [
      'succeeded without hooks',
      buildOperation({ phase: 'Succeeded', resources: [applied] }),
      [
        'Queued:complete',
        'PreSync:skipped',
        'Sync:complete',
        'PostSync:skipped',
        'Succeeded:complete',
      ],
    ],
    [
      'failed in a PostSync hook',
      buildOperation({
        phase: 'Failed',
        resources: [hook('PreSync', 'Succeeded'), applied, hook('PostSync', 'Failed')],
      }),
      ['Queued:complete', 'PreSync:complete', 'Sync:complete', 'PostSync:failed', 'Failed:failed'],
    ],
    [
      'failed before anything rendered',
      buildOperation({ phase: 'Error', message: 'ComparisonError', resources: [] }),
      ['Queued:complete', 'PreSync:skipped', 'Sync:failed', 'PostSync:upcoming', 'Failed:failed'],
    ],
    [
      'terminated mid-sync',
      buildOperation({
        phase: 'Failed',
        message: 'Operation terminated',
        resources: [hook('PreSync', 'Succeeded'), applied],
      }),
      [
        'Queued:complete',
        'PreSync:complete',
        'Sync:failed',
        'PostSync:upcoming',
        'Terminated:failed',
      ],
    ],
  ])('%s', (_, operation, expected) => {
    expect(states(operation)).toEqual(expected)
  })

  it('summarises outcome, phase, and progress', () => {
    const running = buildOperation({
      phase: 'Running',
      resources: [hook('PreSync', 'Succeeded'), applied],
    })
    expect(operationOutcome(running)).toBe('running')
    expect(currentPhaseLabel(running)).toBe('Sync phase')
    expect(currentPhaseLabel(buildOperation({ phase: 'Terminating' }))).toBe('Terminating')
    expect(operationOutcome(buildOperation({ phase: 'Succeeded' }))).toBe('succeeded')
  })
})

describe('operationCount', () => {
  const synced = (name: string, status: string) => ({ ...applied, name, status })

  it('counts what is applied so far, and nothing once all of it is', () => {
    const half = buildOperation({
      phase: 'Running',
      resources: [synced('a', 'Synced'), synced('b', '')],
    })
    expect(operationCount(half)).toEqual({ done: 1, total: 2 })
    expect(operationProgressText(half)).toBe('Sync phase, 1 of 2 resources')

    const all = buildOperation({ phase: 'Running', resources: [synced('a', 'Synced')] })
    expect(operationCount(all)).toBeNull()
    expect(operationProgressText(all)).toBe('Sync phase')
  })
})

describe('formatElapsed', () => {
  it.each([
    [0, '0:00'],
    [42_000, '0:42'],
    [725_000, '12:05'],
    [3_723_000, '1:02:03'],
  ])('%i ms reads %s', (ms, expected) => {
    expect(formatElapsed(ms)).toBe(expected)
  })
})

describe('commitForDeploy', () => {
  const commits = [
    buildRevision({ sha: 'ccc3333aaaa0000', committedAt: '2026-09-20T12:00:00Z' }),
    buildRevision({ sha: 'bbb2222aaaa0000', committedAt: '2026-09-19T12:00:00Z' }),
  ]

  it.each([
    ['an exact full SHA', 'bbb2222aaaa0000', '2026-09-21T00:00:00Z', 'bbb2222aaaa0000'],
    ['an exact short SHA', 'ccc3333', null, 'ccc3333aaaa0000'],
    [
      'a HEAD that never touched the file',
      'fff9999000000000',
      '2026-09-19T18:00:00Z',
      'bbb2222aaaa0000',
    ],
    [
      'a deploy after the newest commit',
      'fff9999000000000',
      '2026-09-22T00:00:00Z',
      'ccc3333aaaa0000',
    ],
    ['a deploy older than the listed history', 'fff9999000000000', '2026-01-01T00:00:00Z', null],
    ['no SHA and no time', '', null, null],
  ])('matches %s', (_, sha, at, expected) => {
    expect(commitForDeploy(commits, sha, at)?.sha ?? null).toBe(expected)
  })
})

describe('deployState', () => {
  const deploy = (clusterName: string, live: boolean, at: string | null = null) => ({
    targetId: clusterName,
    clusterName,
    at,
    live,
    automated: true,
  })

  it.each([
    [
      'every cluster',
      [deploy('a', true), deploy('b', true)],
      2,
      { live: true, text: 'Live on all 2 clusters', at: null },
    ],
    ['some of them', [deploy('a', true)], 2, { live: true, text: 'Live on a', at: null }],
    [
      'an earlier deploy, by its latest time',
      [deploy('a', false, '2026-09-19T00:00:00Z'), deploy('b', false, '2026-09-20T00:00:00Z')],
      2,
      { live: false, text: 'Deployed', at: '2026-09-20T00:00:00Z' },
    ],
    ['nothing', [], 2, null],
  ])('%s', (_, deploys, count, expected) => {
    expect(deployState(deploys, count)).toEqual(expected)
  })
})

describe('events', () => {
  const warning = buildEvent({
    type: 'Warning',
    reason: 'BackOff',
    lastSeen: '2026-09-20T10:00:00Z',
  })
  const normal = buildEvent({
    reason: 'Synced',
    lastSeen: '2026-09-20T11:00:00Z',
    object: { kind: 'Application', name: 'payments-api' },
  })

  it('puts objects with warnings first, then the most recent', () => {
    expect(groupEvents([normal, warning]).map((group) => group.object.kind)).toEqual([
      'Pod',
      'Application',
    ])
  })

  it('splits a group into its warnings and the rest', () => {
    const [group] = groupEvents([warning, { ...normal, object: warning.object }])
    const { warnings, normal: routine } = splitEvents(group)
    expect(warnings.map((event) => event.reason)).toEqual(['BackOff'])
    expect(routine.map((event) => event.reason)).toEqual(['Synced'])
  })

  it('filters by type, kind, and text', () => {
    const filters = { warningsOnly: false, kind: '', search: '' }
    expect(filterEvents([normal, warning], { ...filters, warningsOnly: true })).toEqual([warning])
    expect(filterEvents([normal, warning], { ...filters, kind: 'Application' })).toEqual([normal])
    expect(filterEvents([normal, warning], { ...filters, search: 'backoff' })).toEqual([warning])
  })
})

describe('syncActionLabel', () => {
  it.each([
    [false, 1, 'Sync 1 target'],
    [false, 3, 'Sync 3 targets'],
    [true, 2, 'Dry run on 2 targets'],
  ])('dry run %s on %i', (dryRun, count, expected) => {
    expect(syncActionLabel(dryRun, count)).toBe(expected)
  })
})

describe('describeSync', () => {
  it('reads options as consequences', () => {
    expect(
      describeSync(
        { prune: true, dryRun: false, force: true, applyOutOfSyncOnly: true },
        ['a', 'b', 'c'],
        'main',
      ),
    ).toBe(
      'Apply the latest commit on main to a, b, and c. Resources removed from Git are deleted. Only resources that are out of sync are applied. Resources that cannot be patched are deleted and recreated.',
    )
  })

  it('words a dry run as a preview throughout', () => {
    expect(
      describeSync(
        { prune: true, dryRun: true, force: true, applyOutOfSyncOnly: true },
        ['a'],
        'main',
      ),
    ).toBe(
      'Preview a sync of a against the latest commit on main. Nothing on the cluster changes. The results show what a sync would do: resources removed from Git would be deleted. Only resources that are out of sync would be applied. Resources that cannot be patched would be deleted and recreated.',
    )
  })
})

describe('unifiedValuesDiff', () => {
  it('folds long unchanged runs around a change', () => {
    const before = Array.from({ length: 12 }, (_, index) => `key${index}: ${index}`).join('\n')
    const after = before.replace('key6: 6', 'key6: six')
    const lines = unifiedValuesDiff(before, after)
    expect(lines[0]).toEqual({ kind: 'gap', count: 3 })
    expect(lines.filter((line) => line.kind === 'removed')).toHaveLength(1)
    expect(lines.filter((line) => line.kind === 'added')).toHaveLength(1)
    expect(lines.at(-1)).toEqual({ kind: 'gap', count: 2 })
  })

  it('keeps every line unfolded, counts the changes, and words the folds', () => {
    const before = Array.from({ length: 12 }, (_, index) => `key${index}: ${index}`).join('\n')
    const after = before.replace('key6: 6', 'key6: six')
    expect(unifiedDiff(before, after)).toHaveLength(13)
    expect(diffStats(unifiedDiff(before, after))).toEqual({ added: 1, removed: 1 })
    expect(toDiffLines(unifiedValuesDiff(before, after))[0]).toEqual({
      kind: 'skip',
      text: '3 unchanged lines',
    })
  })

  it('is empty when nothing changed', () => {
    expect(unifiedValuesDiff('a: 1\n', 'a: 1')).toEqual([])
  })
})
