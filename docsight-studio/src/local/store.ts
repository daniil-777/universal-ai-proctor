/**
 * Where the browser engine keeps jobs: IndexedDB, so that a reload or a later visit finds them again. Nothing
 * leaves the device. A browser without IndexedDB (a private window in some browsers, the unit tests) keeps them in
 * memory for the session.
 *
 * Two object stores: `jobs` holds each job as one JSON-safe record (StoredJob); `blobs` holds the files a job was
 * given and the page images it drew, keyed by `src/<job>/<doc>` and `img/<job>/<doc>/<page>`. They are kept as bytes
 * and a media type, not as Blobs: WebKit refuses Blobs in IndexedDB in private and ephemeral sessions.
 */
import type { Decision, Document, DocumentSummary, Job, JobEvent, Manifest, ResultRecord, StageRun } from '@/api/types'

export interface StoredJob {
  info: Job
  manifest: Manifest
  documents: Record<string, Document>
  summaries: Record<string, DocumentSummary>
  runs: StageRun[]
  decisions: Decision[]
  records: ResultRecord[]
  reviewed: number
  events: JobEvent[]
}

export interface Store {
  jobs(): Promise<StoredJob[]>
  putJob(job: StoredJob): Promise<void>
  deleteJob(jobId: string): Promise<void>
  getBlob(key: string): Promise<Blob | null>
  putBlob(key: string, blob: Blob): Promise<void>
}

export const sourceKey = (jobId: string, docId: string) => `src/${jobId}/${docId}`
export const imageKey = (jobId: string, docId: string, page: number) => `img/${jobId}/${docId}/${page}`

/** A file or page image as IndexedDB keeps it. */
interface StoredBytes {
  type: string
  bytes: ArrayBuffer
}

/** Structured clone keeps the job apart from the live object the engine goes on changing. */
const copy = <T>(value: T): T => structuredClone(value)

export class MemoryStore implements Store {
  private readonly jobRecords = new Map<string, StoredJob>()
  private readonly blobs = new Map<string, Blob>()
  jobs() {
    return Promise.resolve([...this.jobRecords.values()].map(copy))
  }
  putJob(job: StoredJob) {
    this.jobRecords.set(job.info.id, copy(job))
    return Promise.resolve()
  }
  deleteJob(jobId: string) {
    this.jobRecords.delete(jobId)
    for (const key of [...this.blobs.keys()]) if (key.startsWith(`src/${jobId}/`) || key.startsWith(`img/${jobId}/`)) this.blobs.delete(key)
    return Promise.resolve()
  }
  getBlob(key: string) {
    return Promise.resolve(this.blobs.get(key) ?? null)
  }
  putBlob(key: string, blob: Blob) {
    this.blobs.set(key, blob)
    return Promise.resolve()
  }
}

const DB_NAME = 'docsight-studio'
const DB_VERSION = 1

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}

export class IdbStore implements Store {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory: IDBFactory = indexedDB): Promise<IdbStore> {
    const req = factory.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('jobs')) db.createObjectStore('jobs')
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
    }
    return new IdbStore(await request(req))
  }

  async jobs() {
    const tx = this.db.transaction('jobs', 'readonly')
    const all = (await request(tx.objectStore('jobs').getAll())) as StoredJob[]
    return all
  }

  async putJob(job: StoredJob) {
    const tx = this.db.transaction('jobs', 'readwrite')
    tx.objectStore('jobs').put(copy(job), job.info.id)
    await done(tx)
  }

  async deleteJob(jobId: string) {
    const tx = this.db.transaction(['jobs', 'blobs'], 'readwrite')
    tx.objectStore('jobs').delete(jobId)
    const blobs = tx.objectStore('blobs')
    // Keys are strings, so every key of a job lies in [prefix, prefix + U+FFFF).
    for (const prefix of [`src/${jobId}/`, `img/${jobId}/`]) blobs.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`))
    await done(tx)
  }

  async getBlob(key: string) {
    const tx = this.db.transaction('blobs', 'readonly')
    const stored = (await request(tx.objectStore('blobs').get(key))) as StoredBytes | undefined
    return stored ? new Blob([stored.bytes], { type: stored.type }) : null
  }

  async putBlob(key: string, blob: Blob) {
    // Read before the transaction opens: a transaction ends when it waits on anything but its own requests.
    const stored: StoredBytes = { type: blob.type, bytes: await blob.arrayBuffer() }
    const tx = this.db.transaction('blobs', 'readwrite')
    tx.objectStore('blobs').put(stored, key)
    await done(tx)
  }
}

/** IndexedDB when the browser offers it, memory otherwise. */
export async function openStore(): Promise<Store> {
  if (typeof indexedDB === 'undefined') return new MemoryStore()
  try {
    return await IdbStore.open()
  } catch {
    return new MemoryStore()
  }
}
