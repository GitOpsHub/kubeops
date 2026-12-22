import { describe, expect, it } from 'vitest'
import { clockTime, imageTag, middleTruncate, versionParts } from './format'

describe('imageTag', () => {
  it.each([
    ['ghcr.io/acme/payments-api:2.4.1', '2.4.1'],
    // The colon before the path is a port.
    ['registry.local:5000/acme/api', ''],
    ['registry.local:5000/acme/api:1.0', '1.0'],
    ['ghcr.io/acme/api@sha256:0123456789abcdef', '0123456'],
    // A tag is what people know the build by, so it wins over the digest.
    ['ghcr.io/acme/api:2.0@sha256:0123456789abcdef', '2.0'],
    ['nginx', ''],
    ['nginx:', ''],
    ['', ''],
    [null, ''],
  ])('%s → "%s"', (image, expected) => {
    expect(imageTag(image)).toBe(expected)
  })
})

describe('versionParts', () => {
  it.each([
    ['1.33.5-gke.1162000', '1.33', '.5-gke.1162000'],
    ['1.33', '1.33', ''],
    ['v1.30.2', 'v1.30', '.2'],
    ['', '', ''],
    ['latest', 'latest', ''],
  ])('%s', (version, short, rest) => {
    expect(versionParts(version)).toEqual({ short, rest })
  })
})

describe('middleTruncate', () => {
  it('keeps short text and the distinguishing end of long text', () => {
    expect(middleTruncate('payments-api', 12)).toBe('payments-api')
    const result = middleTruncate('payments-api-7d9f8b6c5d-x2x9k', 16)
    expect(result).toHaveLength(16)
    expect(result.endsWith('-x2x9k')).toBe(true)
  })
})

describe('clockTime', () => {
  it('prints hours and minutes on a 24-hour clock', () => {
    expect(clockTime(new Date(2026, 8, 24, 0, 5))).toBe('00:05')
    expect(clockTime(new Date(2026, 8, 24, 14, 2))).toBe('14:02')
  })
})
