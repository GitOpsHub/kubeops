import type { NodePool } from '../../api/inventory'

type Bounds = Pick<NodePool, 'desiredCount' | 'minCount' | 'maxCount'>

/** "12 of 6 to 20 nodes". A bound the provider did not report is not invented. */
export function poolCapacity({ desiredCount, minCount, maxCount }: Bounds) {
  if (maxCount !== null) return `${desiredCount} of ${minCount ?? 0} to ${maxCount} nodes`
  const nodes = `${desiredCount} ${desiredCount === 1 ? 'node' : 'nodes'}`
  return minCount !== null ? `${nodes}, at least ${minCount}` : nodes
}

/** Reads the number field, or says what is wrong with it. */
export function parseDesiredCount(
  { minCount, maxCount }: Bounds,
  raw: string,
): { count: number | null; error: string } {
  const text = raw.trim()
  const count = Number(text)
  if (text === '' || !Number.isInteger(count) || count < 0) {
    return { count: null, error: 'Enter a nonnegative whole number of nodes.' }
  }
  const min = minCount ?? 0
  // The API sends null for an unbounded pool, and `count > null` is true.
  if (count < min || (maxCount !== null && count > maxCount)) {
    const range = maxCount !== null ? `between ${min} and ${maxCount}` : `at least ${min}`
    return { count: null, error: `Enter a whole number of nodes ${range}.` }
  }
  return { count, error: '' }
}

export function isPoolSettled(status: string) {
  return ['active', 'running', 'succeeded'].includes(status.toLowerCase())
}

const autoscalingWords: Record<NodePool['autoscaling'], string> = {
  enabled: 'Autoscaling on',
  disabled: 'Autoscaling off',
  unknown: 'Autoscaling not reported',
}

export function autoscalingWord(pool: Pick<NodePool, 'autoscaling'>) {
  return autoscalingWords[pool.autoscaling] ?? pool.autoscaling
}
