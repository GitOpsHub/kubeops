import type { AttentionItem } from '../api/overview'
import { plural } from './format'

/** The API returns the worst 20 items and does not say how many were left out. */
export const attentionLimit = 20

const kinds: { kind: AttentionItem['kind']; singular: string }[] = [
  { kind: 'application', singular: 'application' },
  { kind: 'cluster', singular: 'cluster' },
  { kind: 'source', singular: 'source' },
]

/** "a", "a and b", "a, b and c". */
export function joinWords(words: string[]) {
  if (words.length < 2) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/** The fleet's verdict in one sentence, e.g. "4 applications and 1 source need attention". */
export function attentionSentence(items: Pick<AttentionItem, 'kind'>[]) {
  if (items.length === 0) return 'Nothing needs attention'
  if (items.length >= attentionLimit) return `At least ${attentionLimit} items need attention`
  const counted = kinds.flatMap(({ kind, singular }) => {
    const count = items.filter((item) => item.kind === kind).length
    return count > 0 ? [plural(count, singular)] : []
  })
  return `${joinWords(counted)} ${items.length === 1 ? 'needs' : 'need'} attention`
}
