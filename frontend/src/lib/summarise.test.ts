import { describe, expect, it } from 'vitest'
import type { AttentionItem } from '../api/overview'
import { attentionSentence } from './summarise'

function items(applications: number, clusters = 0, sources = 0) {
  const repeat = (kind: AttentionItem['kind'], count: number) =>
    Array.from({ length: count }, () => ({ kind }))
  return [
    ...repeat('source', sources),
    ...repeat('application', applications),
    ...repeat('cluster', clusters),
  ]
}

describe('attentionSentence', () => {
  it.each([
    [items(0), 'Nothing needs attention'],
    [items(1), '1 application needs attention'],
    [items(1, 1), '1 application and 1 cluster need attention'],
    [items(4, 2, 2), '4 applications, 2 clusters and 2 sources need attention'],
    [items(0, 0, 3), '3 sources need attention'],
    [items(19), '19 applications need attention'],
    // The API stops at 20, so 20 only means "20 or more".
    [items(20), 'At least 20 items need attention'],
  ])('%#: %s', (list, expected) => {
    expect(attentionSentence(list)).toBe(expected)
  })
})
