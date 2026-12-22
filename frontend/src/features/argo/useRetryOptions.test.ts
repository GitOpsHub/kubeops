import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSyncOptions, type ArgoAppStatus, type ArgoOperation } from '../../api/argo'
import { buildArgoStatus, buildOperation, buildTarget } from '../../test/mock-api'
import { requestMemoryMs, useRetryOptions } from './useRetryOptions'

const old = '2026-08-04T10:00:00Z'
const ours = '2026-08-04T12:00:01Z'
const later = '2026-08-04T12:00:30Z'
const forced = { ...defaultSyncOptions, force: true, applyOutOfSyncOnly: true }

const failed = (startedAt: string, overrides: Partial<ArgoOperation> = {}) =>
  buildArgoStatus(buildTarget(), {
    operation: buildOperation({ phase: 'Failed', startedAt, ...overrides }),
  })

function setup(status: ArgoAppStatus | undefined = failed(old)) {
  const { result, rerender } = renderHook(
    ({ status: current }) => useRetryOptions({ 'target-1': current }),
    { initialProps: { status } as { status: ArgoAppStatus | undefined } },
  )
  return {
    request: (options = forced) => act(() => result.current.expect(['target-1'], options)),
    forget: () => act(() => result.current.forget(['target-1'])),
    show: (next: ArgoAppStatus) => rerender({ status: next }),
    retry: () => result.current.optionsFor('target-1'),
  }
}

const plain = { ...defaultSyncOptions, targetIds: ['target-1'] }

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useRetryOptions', () => {
  it('repeats the options of the operation they started', () => {
    const page = setup()
    page.request()
    // Still the old failure: the request says nothing about it.
    expect(page.retry()).toEqual(plain)
    page.show(failed(ours))
    expect(page.retry()).toEqual({ ...forced, targetIds: ['target-1'] })
  })

  it('drops them once another operation has taken its place', () => {
    const page = setup()
    page.request()
    page.show(failed(ours))
    page.show(failed(later))
    expect(page.retry()).toEqual(plain)
  })

  it.each([
    ['an automated sync', { initiatedBy: { automated: true } }, true],
    ['a dry run', { dryRun: true }, true],
    ['a sync with another prune setting', { prune: false }, false],
  ])('does not match %s, nor whatever follows it', (_, overrides, prune) => {
    const page = setup()
    page.request()
    page.show(failed(ours, overrides))
    expect(page.retry()).toEqual({ ...plain, prune })
    page.show(failed(later))
    expect(page.retry()).toEqual(plain)
  })

  it('never remembers a dry run, whatever runs next', () => {
    const page = setup()
    page.request({ ...forced, dryRun: true })
    page.show(failed(ours))
    expect(page.retry()).toEqual(plain)
  })

  it('forgets a sync that could not be started', () => {
    const page = setup()
    page.request()
    page.forget()
    page.show(failed(ours))
    expect(page.retry()).toEqual(plain)
  })

  it('gives up on a request that never showed up', () => {
    const page = setup()
    page.request()
    vi.advanceTimersByTime(requestMemoryMs)
    page.show(failed(ours))
    expect(page.retry()).toEqual(plain)
  })

  it('remembers nothing while it cannot tell old operations from new', () => {
    const { result, rerender } = renderHook(({ statuses }) => useRetryOptions(statuses), {
      initialProps: { statuses: {} as Record<string, ArgoAppStatus | undefined> },
    })
    act(() => result.current.expect(['target-1'], forced))
    rerender({ statuses: { 'target-1': failed(old) } })
    expect(result.current.optionsFor('target-1')).toEqual(plain)
  })
})
