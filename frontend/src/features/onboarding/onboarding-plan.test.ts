import { describe, expect, it } from 'vitest'
import { plannedCount, plannedResources, releasePlan, type PlanInput } from './onboarding-plan'

const input: PlanInput = {
  name: 'orders',
  environment: 'dev',
  region: 'us-east-1',
  clusters: [],
  valuesYaml: 'replicaCount: 2\n',
  valuesRepositoryBaseUrl: 'https://github.com/acme',
  valuesRevision: 'main',
}

describe('releasePlan', () => {
  it('knows its shape before the name, and waits for the names', () => {
    const [repository] = releasePlan({ ...input, name: '' })
    expect(repository).toMatchObject({ name: null, waiting: 'after you name it' })
    const argo = repository.children![1]
    expect(argo).toMatchObject({ name: null, waiting: 'after you name it' })
    const workloads = argo.children!.at(-1)!
    expect(workloads.children!.map((node) => [node.label, node.name])).toEqual([
      ['Namespace', null],
      ['Deployment', null],
      ['Service', null],
      ['ServiceAccount', null],
    ])
  })

  it('branches once per chosen cluster', () => {
    const [repository] = releasePlan({
      ...input,
      clusters: [
        { id: 'a', name: 'dev-a', location: 'us-east-1' },
        { id: 'b', name: 'dev-b', location: 'us-east-1' },
      ],
    })
    expect(repository).toMatchObject({
      name: 'acme/orders',
      href: 'https://github.com/acme/orders',
    })
    expect(repository.children![1].children!.map((node) => node.name || node.label)).toEqual([
      'dev-a',
      'dev-b',
      'On each cluster',
    ])
  })

  it('does not wait for a name it already has when the server gives no repository', () => {
    const [repository] = releasePlan({ ...input, valuesRepositoryBaseUrl: '' })
    expect(repository).toMatchObject({ name: null, waiting: 'Not reported' })
  })
})

describe('plannedCount', () => {
  const resources = plannedResources(
    'orders',
    'dev',
    'us-east-1',
    input.valuesYaml,
    input.valuesRepositoryBaseUrl,
    'main',
  )!

  it.each([
    [0, 7],
    [1, 7],
    // The repository and branch are shared; the other five repeat.
    [3, 17],
  ])('on %i clusters is %i', (clusters, expected) => {
    expect(plannedCount(resources, clusters)).toBe(expected)
  })
})
