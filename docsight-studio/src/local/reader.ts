/**
 * The main thread's side of the reading worker (reader.worker.ts). The engine talks to a `Reader`; the tests give it
 * a fake one. Requests are answered in order; aborting one ends the worker, and the next request starts a new one.
 */
import type { ExtractedDocument, OcrLanguage } from '@cueveris/document-intelligence/formats'

export interface PageImage {
  blob: Blob
  width: number
  height: number
}

export interface ReadFile {
  document: ExtractedDocument
  /** Page sizes in points for PDFs; null for files without a page geometry of their own (images use pixels). */
  sizes: { width: number; height: number }[] | null
}

export interface ReadOptions {
  language: OcrLanguage
  signal?: AbortSignal
  onProgress?: (page: number, pages: number, phase: string) => void
}

export interface Reader {
  read(file: File, options: ReadOptions): Promise<ReadFile>
  preview(file: File, page: number, signal?: AbortSignal): Promise<PageImage | null>
  dispose(): void
}

export type ReaderRequest =
  | { id: number; op: 'read'; file: File; assetBase: string; language: OcrLanguage }
  | { id: number; op: 'preview'; file: File; page: number; assetBase: string }

/** A request without its id, which the client adds. */
type RequestBody = ReaderRequest extends infer R ? (R extends ReaderRequest ? Omit<R, 'id'> : never) : never

export type ReaderReply =
  | { id: number; type: 'progress'; page: number; pages: number; phase: string }
  | { id: number; type: 'read'; document: ExtractedDocument; sizes: ReadFile['sizes'] }
  | { id: number; type: 'image'; image: PageImage | null }
  | { id: number; type: 'error'; message: string }

/** Where the readers' assets are: Cueveris's `document-readers/`, a sibling of this app on the same site. */
export function readerAssetBase(baseUri: string): string {
  return new URL('../document-readers/', baseUri).href
}

interface Pending {
  resolve: (reply: ReaderReply) => void
  reject: (error: unknown) => void
  onProgress?: ReadOptions['onProgress']
}

export class WorkerReader implements Reader {
  private worker: Worker | null = null
  private next = 1
  private readonly pending = new Map<number, Pending>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly assetBase: string,
    private readonly createWorker: () => Worker = () => new Worker(new URL('./reader.worker.ts', import.meta.url), { type: 'module' }),
  ) {}

  private start(): Worker {
    if (this.worker) return this.worker
    const worker = this.createWorker()
    worker.onmessage = ({ data }: MessageEvent<ReaderReply>) => {
      const waiting = this.pending.get(data.id)
      if (!waiting) return
      if (data.type === 'progress') return waiting.onProgress?.(data.page, data.pages, data.phase)
      this.pending.delete(data.id)
      if (data.type === 'error') waiting.reject(new Error(data.message))
      else waiting.resolve(data)
    }
    worker.onerror = (event) => this.stop(new Error(event.message || 'The reading worker failed.'))
    this.worker = worker
    return worker
  }

  private stop(reason: unknown) {
    this.worker?.terminate()
    this.worker = null
    for (const waiting of this.pending.values()) waiting.reject(reason)
    this.pending.clear()
  }

  /** One request at a time: the readers keep one OCR model and read one file after another. */
  private ask(request: RequestBody, signal?: AbortSignal, onProgress?: ReadOptions['onProgress']): Promise<ReaderReply> {
    const run = () =>
      new Promise<ReaderReply>((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException('The job was cancelled.', 'AbortError'))
        const id = this.next++
        const abort = () => this.stop(new DOMException('The job was cancelled.', 'AbortError'))
        signal?.addEventListener('abort', abort, { once: true })
        this.pending.set(id, {
          resolve: (reply) => {
            signal?.removeEventListener('abort', abort)
            resolve(reply)
          },
          reject: (error) => {
            signal?.removeEventListener('abort', abort)
            reject(error instanceof Error ? error : new Error(String(error)))
          },
          onProgress,
        })
        this.start().postMessage({ ...request, id })
      })
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  async read(file: File, options: ReadOptions): Promise<ReadFile> {
    const reply = await this.ask({ op: 'read', file, assetBase: this.assetBase, language: options.language }, options.signal, options.onProgress)
    if (reply.type !== 'read') throw new Error('The reading worker answered out of turn.')
    return { document: reply.document, sizes: reply.sizes }
  }

  async preview(file: File, page: number, signal?: AbortSignal): Promise<PageImage | null> {
    const reply = await this.ask({ op: 'preview', file, page, assetBase: this.assetBase }, signal)
    if (reply.type !== 'image') throw new Error('The reading worker answered out of turn.')
    return reply.image
  }

  dispose(): void {
    this.stop(new DOMException('The reader was closed.', 'AbortError'))
  }
}
