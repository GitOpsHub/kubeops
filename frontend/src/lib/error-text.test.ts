import { describe, expect, it } from 'vitest'
import { errorReason } from './error-text'

describe('errorReason', () => {
  it.each([
    [
      'operation error STS: AssumeRoleWithWebIdentity, https response error StatusCode: 403, api error AccessDenied: Not authorized to perform sts:AssumeRoleWithWebIdentity',
      'AccessDenied: Not authorized to perform sts:AssumeRoleWithWebIdentity',
    ],
    ['rpc error: code = Unavailable desc = connection refused', 'connection refused'],
    ['list clusters failed, caused by: context deadline exceeded', 'context deadline exceeded'],
    // The innermost marker is the closest to the cause.
    ['caused by: rpc error: code = Unknown desc = quota exceeded', 'quota exceeded'],
    ['database is unavailable', 'database is unavailable'],
    // A marker with nothing after it explains nothing.
    ['rpc error: code = Unknown desc = ', 'rpc error: code = Unknown desc ='],
  ])('%s', (message, expected) => {
    expect(errorReason(message)).toBe(expected)
  })
})
