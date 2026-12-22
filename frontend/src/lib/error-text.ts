/**
 * Cloud SDK and gRPC errors lead with the call that failed and end with the
 * reason: "operation error STS: AssumeRole..., AccessDenied: not authorized".
 * When there is room for one clause, the reason is the one worth showing.
 */
const reasonMarkers = [/AccessDenied(?:Exception)?:\s*/, /\bdesc = /, /\bcaused by:\s*/i]

/** The reason inside a provider error, or the whole message when none is marked. */
export function errorReason(message: string) {
  const text = message.trim()
  // The last marker wins: errors wrap from the outside in.
  let reason = ''
  let start = -1
  for (const marker of reasonMarkers) {
    for (const match of text.matchAll(new RegExp(marker.source, `${marker.flags}g`))) {
      if (match.index <= start) continue
      const keep = match[0].startsWith('AccessDenied') ? match.index : match.index + match[0].length
      const clause = text.slice(keep).trim()
      if (!clause || clause === 'AccessDenied:') continue
      start = match.index
      reason = clause
    }
  }
  return reason || text
}
