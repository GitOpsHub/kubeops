import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApplication, buildTarget, mockAPI } from '../../test/mock-api'
import {
  driftedShare,
  failedTargetReasons,
  getApplicationReleases,
  releaseOptions,
} from './application-detail'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('getApplicationReleases', () => {
  it('lists releases in promotion order, then by region', async () => {
    mockAPI({
      applications: [
        buildApplication({ id: 'a', environment: 'prod', region: 'us-east-1' }),
        buildApplication({ id: 'b', environment: 'qa' }),
        buildApplication({ id: 'c', environment: 'prod', region: 'eu-west-1' }),
        buildApplication({ id: 'd', environment: 'dev' }),
      ],
    })
    const releases = await getApplicationReleases('a')
    expect(releases.map((release) => release.id)).toEqual(['d', 'b', 'c', 'a'])
  })
})

describe('failedTargetReasons', () => {
  it('names every failed cluster with the reason the API recorded', () => {
    expect(
      failedTargetReasons([
        buildTarget({ clusterName: 'prod-us-east', status: 'healthy', message: '' }),
        buildTarget({
          id: 'target-2',
          clusterName: 'demo-aws-spot',
          status: 'failed',
          message: 'Argo CD rejected the application (HTTP 403)',
        }),
        buildTarget({
          id: 'target-3',
          clusterName: 'gke-dev',
          status: 'failed',
          message: 'Argo CD could not be reached.',
        }),
      ]),
    ).toBe(
      'demo-aws-spot: Argo CD rejected the application (HTTP 403); gke-dev: Argo CD could not be reached',
    )
  })

  it('names a failed cluster that carries no reason, and stays empty when nothing failed', () => {
    expect(failedTargetReasons([buildTarget({ status: 'failed', message: undefined })])).toBe(
      'prod-us-east',
    )
    expect(failedTargetReasons([buildTarget({ status: 'healthy' })])).toBe('')
    expect(failedTargetReasons([])).toBe('')
  })
})

describe('releaseOptions', () => {
  it('adds the region only where the environment alone is ambiguous', () => {
    const release = (id: string, environment: string, region: string) =>
      buildApplication({ id, environment, region } as Parameters<typeof buildApplication>[0])
    expect(
      releaseOptions([
        release('a', 'dev', 'us-east-1'),
        release('b', 'prod', 'us-east-1'),
        release('c', 'prod', 'eu-west-1'),
      ]).map((option) => option.label),
    ).toEqual(['dev', 'prod us-east-1', 'prod eu-west-1'])
  })
})

describe('driftedShare', () => {
  it.each([
    ['some', ['OutOfSync', 'Synced', 'Synced'], ' on 1 of 3'],
    ['all', ['OutOfSync', 'OutOfSync'], ''],
    ['none', ['Synced'], ''],
  ])('%s', (_, statuses, expected) => {
    expect(driftedShare(statuses.map((syncStatus) => buildTarget({ syncStatus })))).toBe(expected)
  })
})
