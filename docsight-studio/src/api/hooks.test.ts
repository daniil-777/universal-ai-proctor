import { describe, expect, it } from 'vitest'

import { ApiError } from './client'
import { keysInvalidatedBy, queryKeys, shouldRetry } from './hooks'
import type { EventType, JobEvent } from './types'

const event = (type: EventType): JobEvent => ({ seq: 1, ts: 0, job_id: 'j1', type, scope: 'corpus', data: {} })

describe('keysInvalidatedBy', () => {
  it('job events refresh the job and the job list', () => {
    expect(keysInvalidatedBy(event('job.finished'), 'j1')).toEqual([queryKeys.jobs, queryKeys.job('j1')])
  })

  it('stage events refresh runs and documents, by prefix, never content', () => {
    const keys = keysInvalidatedBy(event('stage.finished'), 'j1')
    expect(keys).toContainEqual(['job', 'j1', 'runs'])
    expect(keys).toContainEqual(['job', 'j1', 'documents'])
    expect(keys).toContainEqual(['job', 'j1', 'document'])
  })

  it('decisions, checks and review requests refresh their own lists', () => {
    expect(keysInvalidatedBy(event('decision.made'), 'j1')).toEqual([['job', 'j1', 'decisions']])
    expect(keysInvalidatedBy(event('check.failed'), 'j1')).toEqual([queryKeys.results('j1')])
    expect(keysInvalidatedBy(event('review.requested'), 'j1')).toContainEqual(queryKeys.review('j1'))
  })

  it('prefix keys match the keys the hooks use', () => {
    expect(queryKeys.runs('j1', 'page:ab:1').slice(0, 3)).toEqual(['job', 'j1', 'runs'])
    expect(queryKeys.documents('j1').slice(0, 3)).toEqual(['job', 'j1', 'documents'])
    expect(queryKeys.document('j1', 'ab', 1).slice(0, 3)).toEqual(['job', 'j1', 'document'])
    expect(queryKeys.decisions('j1', 'page:ab:1').slice(0, 3)).toEqual(['job', 'j1', 'decisions'])
  })
})

describe('shouldRetry', () => {
  it('retries a server or network failure once and a client error never', () => {
    expect(shouldRetry(0, new ApiError(503, {}, 'x'))).toBe(true)
    expect(shouldRetry(1, new ApiError(503, {}, 'x'))).toBe(false)
    expect(shouldRetry(0, new ApiError(0, {}, 'x'))).toBe(true)
    expect(shouldRetry(0, new ApiError(404, {}, 'x'))).toBe(false)
    expect(shouldRetry(0, new ApiError(422, {}, 'x'))).toBe(false)
  })
})
