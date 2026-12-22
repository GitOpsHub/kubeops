import { describe, expect, it } from 'vitest'
import type { ResourceNode } from '../../api/onboarding'
import { buildResource } from '../../test/mock-api'
import { groupResources, splitConnected, troublePath } from './group-resources'
import { troubleReason } from './resource-trouble'

const pod = (uid: string, over: Partial<ResourceNode> = {}) =>
  buildResource({
    uid,
    name: uid,
    kind: 'Pod',
    group: '',
    parentUid: 'rs',
    syncStatus: '',
    ...over,
  })
const replicaSet = (uid: string, over: Partial<ResourceNode> = {}) =>
  buildResource({ uid, name: uid, kind: 'ReplicaSet', parentUid: 'dep', syncStatus: '', ...over })
const names = (nodes: ResourceNode[]) => nodes.map((node) => node.name)

describe('groupResources', () => {
  it.each<[string, ResourceNode[], string[]]>([
    ['folds healthy siblings', [pod('a'), pod('b'), pod('c')], ['3 pods healthy']],
    ['leaves one pod as itself', [pod('a')], ['a']],
    [
      'never folds a pod in trouble',
      [pod('a'), pod('b'), pod('bad', { healthStatus: 'Degraded' })],
      ['2 pods healthy', 'bad'],
    ],
    [
      'never folds a pod on its way or without a health',
      [pod('new', { healthStatus: 'Progressing' }), pod('odd', { healthStatus: '' })],
      ['new', 'odd'],
    ],
    [
      'keeps the pods of different owners apart',
      [pod('a'), pod('b'), pod('c', { parentUid: 'other' })],
      ['2 pods healthy', 'c'],
    ],
    [
      'folds the ReplicaSets left from old rollouts',
      [replicaSet('rs'), replicaSet('old-1'), replicaSet('old-2'), pod('a')],
      ['rs', '2 older ReplicaSets', 'a'],
    ],
    [
      'does not call the ReplicaSet of a workload scaled to nothing old',
      [replicaSet('rs')],
      ['rs'],
    ],
  ])('%s', (_, nodes, expected) => {
    expect(names(groupResources(nodes, nodes).nodes)).toEqual(expected)
  })

  it('keeps an expanded group as separate resources', () => {
    const nodes = [pod('a'), pod('b')]
    const [group] = groupResources(nodes, nodes).nodes
    expect(names(groupResources(nodes, nodes, new Set([group.uid])).nodes)).toEqual(['a', 'b'])
  })

  it('judges a ReplicaSet by every reported pod, not only those the filter left', () => {
    const all = [replicaSet('rs'), replicaSet('old'), pod('a')]
    expect(names(groupResources(all.slice(0, 2), all).nodes)).toEqual(['rs', '1 older ReplicaSet'])
  })
})

describe('splitConnected', () => {
  it('lists loose configuration, trouble first, and draws everything else', () => {
    const { drawn, listed } = splitConnected([
      buildResource({ uid: 'cm', kind: 'ConfigMap', name: 'config' }),
      buildResource({ uid: 'dep', kind: 'Deployment', name: 'api' }),
      buildResource({ uid: 'secret', kind: 'Secret', name: 'keys', syncStatus: 'OutOfSync' }),
    ])
    expect(names(drawn)).toEqual(['api'])
    expect(names(listed)).toEqual(['keys', 'config'])
  })
})

describe('troublePath', () => {
  it('climbs from an unhealthy card to everything that leads to it', () => {
    const edges = [
      { from: 'svc', to: 'dep' },
      { from: 'dep', to: 'rs' },
      { from: 'rs', to: 'bad' },
      { from: 'rs', to: 'good' },
    ]
    expect([...troublePath(['bad'], edges)].sort()).toEqual(['bad', 'dep', 'rs', 'svc'])
  })
})

describe('troubleReason', () => {
  it.each<[string, Partial<ResourceNode>, string]>([
    [
      'reason and restarts',
      {
        healthStatus: 'Degraded',
        info: [
          { name: 'Status Reason', value: 'CrashLoopBackOff' },
          { name: 'Restart Count', value: '14' },
        ],
      },
      'CrashLoopBackOff, 14 restarts',
    ],
    ['health when nothing explains it', { healthStatus: 'Degraded', info: [] }, 'Degraded'],
    [
      'nothing for a healthy resource, however often it restarted',
      { healthStatus: 'Healthy', info: [{ name: 'Restart Count', value: '3' }] },
      '',
    ],
  ])('says %s', (_, over, expected) => {
    expect(troubleReason(buildResource(over))).toBe(expected)
  })
})
