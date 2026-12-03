/**
 * The reading worker of the browser engine: it reads one file at a time with Cueveris's on-device readers (native
 * PDF text with pdf.js, OCR with Tesseract.js, and PP-OCRv5 mobile for photographed English paper) and draws page
 * images. Everything runs on this device; the readers' assets come from the same origin.
 */
import { createDocumentReader, documentPageSizes, previewDocumentPage, type OcrLanguage } from '@cueveris/document-intelligence/formats'

import type { ReaderReply, ReaderRequest } from './reader'

type Reader = ReturnType<typeof createDocumentReader>
let reader: Reader | null = null
let readerKey = ''
/** Page images are stored as JPEG: about a fifth of the PNG the readers draw, and plenty for highlighting. */
const JPEG_QUALITY = 0.86

const post = (reply: ReaderReply) => (self as unknown as Worker).postMessage(reply)

function readerFor(assetBase: string, language: OcrLanguage, onProgress: (page: number, pages: number, phase: string) => void): Reader {
  const key = JSON.stringify([assetBase, language])
  if (!reader || key !== readerKey) {
    reader?.dispose()
    reader = createDocumentReader({ assetBase, language, onProgress: ({ page, pages, phase }) => onProgress(page, pages, phase) })
    readerKey = key
  }
  return reader
}

let progress: ((page: number, pages: number, phase: string) => void) | null = null

async function asJpeg(png: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(png)
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')
    if (!context) return { blob: png, width: bitmap.width, height: bitmap.height }
    context.fillStyle = '#fff' // a transparent PNG must not turn black
    context.fillRect(0, 0, bitmap.width, bitmap.height)
    context.drawImage(bitmap, 0, 0)
    return { blob: await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY }), width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

self.onmessage = async ({ data }: MessageEvent<ReaderRequest>) => {
  const { id } = data
  try {
    if (data.op === 'read') {
      const read = readerFor(data.assetBase, data.language, (page, pages, phase) => progress?.(page, pages, phase))
      progress = (page, pages, phase) => post({ id, type: 'progress', page, pages, phase })
      const document = await read.read(data.file)
      progress = null
      const sizes = await documentPageSizes(data.file, { assetBase: data.assetBase }).catch(() => null)
      post({ id, type: 'read', document, sizes })
      return
    }
    const png = await previewDocumentPage(data.file, data.page, { assetBase: data.assetBase })
    post({ id, type: 'image', image: png ? await asJpeg(png) : null })
  } catch (error) {
    progress = null
    post({ id, type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
