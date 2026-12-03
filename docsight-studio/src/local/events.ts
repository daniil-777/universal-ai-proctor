/**
 * A job's events, as the service's event stream delivers them (GET /v1/jobs/{id}/events), kept in this browser.
 *
 * Every job has one ordered log; `seq` starts at 1. A stream opened with `?last_event_id=n` replays what came after
 * n and then follows the log. After a terminal event the stream ends the way the service ends it: an error with the
 * source closed, which `openEventStream` (api/client.ts) takes as the end of the job.
 */
import type { EventSourceLike } from '@/api/client'
import type { EventType, JobEvent } from '@/api/types'

export const TERMINAL: ReadonlySet<EventType> = new Set(['job.finished', 'job.failed', 'job.cancelled'])
const CLOSED = 2

type Listener = (event: JobEvent) => void

export class EventLog {
  private readonly logs = new Map<string, JobEvent[]>()
  private readonly listeners = new Map<string, Set<Listener>>()

  /** Takes over a log read from storage. */
  load(jobId: string, events: JobEvent[]): void {
    this.logs.set(jobId, [...events].sort((a, b) => a.seq - b.seq))
  }

  events(jobId: string): readonly JobEvent[] {
    return this.logs.get(jobId) ?? []
  }

  forget(jobId: string): void {
    this.logs.delete(jobId)
    this.listeners.delete(jobId)
  }

  emit(jobId: string, type: EventType, scope = 'corpus', data: Record<string, unknown> = {}): JobEvent {
    const log = this.logs.get(jobId) ?? []
    const event: JobEvent = { seq: (log.at(-1)?.seq ?? 0) + 1, ts: Date.now() / 1000, job_id: jobId, type, scope, data }
    log.push(event)
    this.logs.set(jobId, log)
    for (const listener of [...(this.listeners.get(jobId) ?? [])]) listener(event)
    return event
  }

  subscribe(jobId: string, listener: Listener): () => void {
    const set = this.listeners.get(jobId) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(jobId, set)
    return () => set.delete(listener)
  }

  /** An EventSource for `…/v1/jobs/{id}/events[?last_event_id=n]`. */
  source(url: string): EventSourceLike {
    const [path = '', search = ''] = url.split('?')
    const match = /\/v1\/jobs\/([^/]+)\/events$/.exec(path)
    const jobId = match ? decodeURIComponent(match[1]!) : ''
    const after = Number(new URLSearchParams(search).get('last_event_id') ?? 0) || 0
    const handlers = new Map<string, Set<(event: MessageEvent<string>) => void>>()
    let unsubscribe: (() => void) | null = null
    const source: EventSourceLike = {
      readyState: 0,
      onerror: null,
      onopen: null,
      addEventListener: (type, listener) => {
        const set = handlers.get(type) ?? new Set()
        set.add(listener)
        handlers.set(type, set)
      },
      close: () => {
        source.readyState = CLOSED
        unsubscribe?.()
        unsubscribe = null
      },
    }
    const deliver = (event: JobEvent) => {
      if (source.readyState === CLOSED || event.seq <= after) return
      const message = { data: JSON.stringify({ ...event.data, job_id: event.job_id, scope: event.scope, ts: event.ts }), lastEventId: String(event.seq) }
      for (const handler of handlers.get(event.type) ?? []) handler(message as MessageEvent<string>)
      if (TERMINAL.has(event.type)) end()
    }
    const end = () => {
      queueMicrotask(() => {
        if (source.readyState === CLOSED) return
        source.readyState = CLOSED
        unsubscribe?.()
        unsubscribe = null
        source.onerror?.(new Event('error'))
      })
    }
    // Opened asynchronously, as a real EventSource is: the caller attaches its listeners first.
    queueMicrotask(() => {
      if (source.readyState === CLOSED) return
      if (!this.logs.has(jobId)) {
        source.readyState = CLOSED
        source.onerror?.(new Event('error'))
        return
      }
      source.readyState = 1
      source.onopen?.(new Event('open'))
      for (const event of this.events(jobId)) deliver(event)
      if (source.readyState !== CLOSED) unsubscribe = this.subscribe(jobId, deliver)
    })
    return source
  }
}
