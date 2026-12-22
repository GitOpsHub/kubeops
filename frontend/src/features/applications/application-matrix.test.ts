import { describe, expect, it } from 'vitest'
import type { ApplicationDeployment, ApplicationOnboarding } from '../../api/onboarding'
import { buildApplication, buildTarget } from '../../test/mock-api'
import { groupApplications } from './application-groups'
import { matrixCells, releaseStanding } from './application-matrix'

type Shape = [status: ApplicationDeployment['status'], sync: string, health: string]

function release(shapes: Shape[], status: ApplicationOnboarding['status'] = 'partial') {
  return buildApplication({
    status,
    targets: shapes.map(([targetStatus, syncStatus, healthStatus], index) =>
      buildTarget({ id: `t${index}`, status: targetStatus, syncStatus, healthStatus }),
    ),
  })
}

const settled: Shape = ['healthy', 'Synced', 'Healthy']

describe('releaseStanding', () => {
  it.each<[string, Shape[], string, string, string]>([
    ['settled', [settled, settled], 'ok', '', 'healthy, synced'],
    [
      'both axes off, on different targets',
      [settled, ['failed', 'OutOfSync', 'Degraded'], ['progressing', 'OutOfSync', 'Healthy']],
      'err',
      'Degraded on 1 of 3',
      'degraded on 1 of 3, out of sync on 2 of 3',
    ],
    [
      'drift alone',
      [settled, ['healthy', 'OutOfSync', 'Healthy']],
      'warn',
      'Out of sync on 1 of 2',
      'out of sync on 1 of 2',
    ],
    ['one target needs no share', [['failed', 'Synced', 'Missing']], 'err', 'Missing', 'missing'],
    [
      'a failure health does not explain',
      [settled, ['failed', 'Synced', 'Progressing']],
      'err',
      'Failed on 1 of 2',
      'failed on 1 of 2, progressing on 1 of 2',
    ],
    [
      'nothing reported on either axis',
      [['progressing', 'Unknown', 'Unknown']],
      'idle',
      'Unknown',
      'health unknown, sync unknown',
    ],
    [
      'a failure with nothing reported on either axis',
      [['failed', 'Unknown', 'Unknown']],
      'err',
      'Failed',
      'failed, health unknown, sync unknown',
    ],
  ])('%s', (_, shapes, tone, reason, detail) => {
    expect(releaseStanding(release(shapes))).toMatchObject({ tone, reason, detail })
  })

  it('does not call the missing resources of an offboarded release a fault', () => {
    expect(releaseStanding(release([['offboarded', 'Unknown', 'Missing']], 'offboarded'))).toEqual({
      sync: 'Unknown',
      health: 'Unknown',
      tone: 'idle',
      failed: false,
      reason: 'Offboarded',
      detail: 'offboarded',
    })
  })

  it('says a release without targets has none', () => {
    expect(releaseStanding(release([])).reason).toBe('No targets')
    expect(releaseStanding(release([], 'failed'))).toMatchObject({
      tone: 'err',
      reason: 'Failed, no targets',
    })
  })
})

describe('matrixCells', () => {
  const record = (environment: string, tag: string, region = 'us-east-1') =>
    buildApplication({
      id: `${environment}-${region}`,
      environment,
      region,
      image: tag && `registry.example.test:5000/payments-api:${tag}`,
    })
  const cells = (...records: ApplicationOnboarding[]) =>
    matrixCells(groupApplications(records)[0], ['dev', 'qa', 'prod'])

  it('marks a version the next deployed environment does not run', () => {
    const [dev, qa, prod] = cells(record('dev', '2.0.0'), record('prod', '1.0.0'))
    expect(dev.releases[0]).toMatchObject({ tag: '2.0.0', differsFrom: 'prod' })
    expect(qa.releases).toEqual([])
    expect(prod.releases[0].differsFrom).toBe('')
  })

  it('marks nothing when versions agree or one is not reported', () => {
    expect(cells(record('dev', '1.0.0'), record('prod', '1.0.0'))[0].releases[0].differsFrom).toBe(
      '',
    )
    expect(cells(record('dev', ''), record('prod', '1.0.0'))[0].releases[0].differsFrom).toBe('')
    expect(cells(record('dev', '1.0.0'), record('prod', ''))[0].releases[0].differsFrom).toBe('')
  })

  it('names the region only where an environment has more than one', () => {
    const [dev, , prod] = cells(
      record('dev', '1.0.0'),
      record('prod', '1.0.0', 'us-east-1'),
      record('prod', '1.0.0', 'us-east-2'),
    )
    expect(dev.releases.map((item) => item.region)).toEqual([''])
    expect(prod.releases.map((item) => item.region)).toEqual(['us-east-1', 'us-east-2'])
  })
})
