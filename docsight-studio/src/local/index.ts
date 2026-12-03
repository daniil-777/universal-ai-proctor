/**
 * The browser back end of the Studio (runtime.ts, local mode): the engine, its store and reader, and a `fetch` that
 * answers the service's REST paths. Loaded as its own chunk, only when the build reads documents in the browser.
 */
import type { LocalBackend } from '@/api/runtime'
import type { ExportFormat } from '@/api/types'

import { body, exportOf, route } from './backend'
import { LocalEngine, ocrLanguage } from './engine'
import { readerAssetBase, WorkerReader } from './reader'
import { MemoryStore, openStore, type Store } from './store'

/** A Store that waits for IndexedDB to open; the engine can be made at once. */
function lazyStore(): Store {
  const opened = openStore().catch(() => new MemoryStore())
  return {
    jobs: async () => (await opened).jobs(),
    putJob: async (job) => (await opened).putJob(job),
    deleteJob: async (jobId) => (await opened).deleteJob(jobId),
    getBlob: async (key) => (await opened).getBlob(key),
    putBlob: async (key, blob) => (await opened).putBlob(key, blob),
  }
}

export function createLocalBackend(): LocalBackend {
  const engine = new LocalEngine({
    store: lazyStore(),
    reader: new WorkerReader(readerAssetBase(document.baseURI)),
    language: ocrLanguage(navigator.languages ?? [navigator.language]),
  })
  return {
    fetch: async (input, init) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const url = new URL(raw, document.baseURI)
      // The Studio's paths are under its base (<base href>); the engine answers them from the base on.
      const base = new URL(document.baseURI).pathname.replace(/\/$/, '')
      const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) || '/' : url.pathname
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      return route(engine, method, path, url.searchParams, body(init))
    },
    pageImageUrl: (jobId, docId, page) => engine.pageImageUrl(jobId, docId, page),
    eventSource: (url) => engine.log.source(url),
    download: async (jobId: string, format: ExportFormat) => {
      await engine.ready
      const file = exportOf(engine, jobId, format)
      const href = URL.createObjectURL(file.data)
      const link = Object.assign(document.createElement('a'), { href, download: file.name })
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(href), 60_000)
    },
  }
}
