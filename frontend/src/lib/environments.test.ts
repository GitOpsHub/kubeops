import { describe, expect, it } from 'vitest'
import { compareEnvironments } from './environments'

describe('compareEnvironments', () => {
  it('follows promotion order, then puts unknown environments last by name', () => {
    expect(['prod', 'sandbox', 'qa', 'demo', 'dev'].sort(compareEnvironments)).toEqual([
      'dev',
      'qa',
      'prod',
      'demo',
      'sandbox',
    ])
  })
})
