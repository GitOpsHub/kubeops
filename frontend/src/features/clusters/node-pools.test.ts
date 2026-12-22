import { describe, expect, it } from 'vitest'
import { parseDesiredCount, poolCapacity } from './node-pools'

const pool = (desiredCount: number, minCount: number | null, maxCount: number | null) => ({
  desiredCount,
  minCount,
  maxCount,
})

describe('node pools', () => {
  it.each([
    [pool(12, 6, 20), '12 of 6 to 20 nodes'],
    [pool(3, null, 5), '3 of 0 to 5 nodes'],
    [pool(3, 1, null), '3 nodes, at least 1'],
    [pool(1, null, null), '1 node'],
  ])('describes %o', (bounds, expected) => {
    expect(poolCapacity(bounds)).toBe(expected)
  })

  it.each([
    ['5', pool(3, 1, 10), 5, ''],
    ['0', pool(3, null, 10), 0, ''],
    // null is "no upper bound", and 50 > null is true.
    ['50', pool(3, 1, null), 50, ''],
    ['50', pool(3, 1, 10), null, 'between 1 and 10'],
    ['0', pool(3, 1, null), null, 'at least 1'],
    ['', pool(3, 1, 10), null, 'whole number'],
    ['2.5', pool(3, 1, 10), null, 'whole number'],
    ['-1', pool(3, null, null), null, 'whole number'],
  ])('reads "%s" for %o', (raw, bounds, count, error) => {
    const result = parseDesiredCount(bounds, raw)
    expect(result.count).toBe(count)
    if (error) expect(result.error).toContain(error)
    else expect(result.error).toBe('')
  })
})
