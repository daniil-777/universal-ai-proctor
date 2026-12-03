import { describe, expect, it } from 'vitest'

import { createCoalescer, openEventStream } from '@/api/client'
import type { JobEvent } from '@/api/types'

import { EventLog } from './events'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the event log of a job', () => {
  it('replays after the last event seen, follows the log and ends after a terminal event', async () => {
    const log = new EventLog()
    log.load('job_1', [])
    log.emit('job_1', 'job.created')
    log.emit('job_1', 'stage.started', 'doc:a', { stage: 'read' })
    const seen: JobEvent[] = []
    let ended = false
    const stream = openEventStream('/docsight/v1/jobs/job_1/events', {
      lastEventId: 1,
      onEvent: (event) => seen.push(event),
      endsAfter: (event) => event.type === 'job.finished',
      onEnd: () => (ended = true),
      createEventSource: (url) => log.source(url),
    })
    await tick()
    expect(seen.map((event) => [event.seq, event.type, event.scope])).toEqual([[2, 'stage.started', 'doc:a']])
    expect(seen[0]!.data).toMatchObject({ stage: 'read', job_id: 'job_1' })
    log.emit('job_1', 'job.finished')
    await tick()
    expect(seen.map((event) => event.type)).toEqual(['stage.started', 'job.finished'])
    expect(ended).toBe(true)
    expect(stream.lastEventId()).toBe(3)
    log.emit('job_1', 'stage.started') // nothing listens after the end
    expect(seen).toHaveLength(2)
  })

  it('stops delivering once closed', async () => {
    const log = new EventLog()
    log.load('job_2', [])
    const seen: string[] = []
    const source = log.source('/v1/jobs/job_2/events')
    source.addEventListener('job.created', () => seen.push('created'))
    await tick()
    log.emit('job_2', 'job.created')
    source.close()
    log.emit('job_2', 'job.created')
    expect(seen).toEqual(['created'])
    expect(createCoalescer).toBeTypeOf('function')
  })

  it('numbers events per job from 1', () => {
    const log = new EventLog()
    log.load('a', [])
    log.load('b', [])
    expect([log.emit('a', 'job.created').seq, log.emit('a', 'job.planned').seq, log.emit('b', 'job.created').seq]).toEqual([1, 2, 1])
  })
})
