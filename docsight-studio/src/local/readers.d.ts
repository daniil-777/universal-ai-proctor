/**
 * The part of Cueveris's on-device reading package (packages/document-intelligence, `/formats`) that the browser
 * engine uses. Vite resolves the module to the package's source (vite.config.ts); this declaration keeps the
 * Studio's type check to the Studio's own code. Types follow packages/document-intelligence/src/formats/types.ts.
 */
declare module '@cueveris/document-intelligence/formats' {
  /** [x0, y0, x1, y1], relative to the top-left of the page, normalized to 0–1. */
  export type Box = [number, number, number, number]
  export type BlockKind = 'text' | 'heading' | 'list' | 'table' | 'caption' | 'diagram'
  export interface SourceBlock {
    page: number
    text: string
    kind: BlockKind
    method: 'native' | 'ocr'
    recognizer?: 'tesseract' | 'pp-ocrv5' | 'trocr'
    role?: string
    bbox?: Box
    confidence?: number
    cells?: string[]
    formField?: { label: string; value: string; origin?: 'pdf' | 'html'; name?: string }
  }
  export interface ExtractedDocument {
    name: string
    pages: number
    blocks: SourceBlock[]
    warnings: string[]
  }
  export type OcrLanguage = 'eng' | 'deu' | 'fra' | 'ita' | 'spa'
  export interface ExtractOptions {
    assetBase?: string
    language?: OcrLanguage
    handwriting?: boolean
    paperDetection?: boolean
    signal?: AbortSignal
    onProgress?: (progress: { page: number; pages: number; phase: 'reading' | 'recognizing' }) => void
  }
  export const READER_LIMITS: Readonly<{ bytes: number; pages: number; blocks: number }>
  export const DOCUMENT_ACCEPT: readonly string[]
  export function createDocumentReader(options?: ExtractOptions): {
    read(file: File): Promise<ExtractedDocument>
    dispose(): void
  }
  export function previewDocumentPage(file: File, page: number, options?: ExtractOptions): Promise<Blob | null>
  export function documentPageSizes(file: File, options?: ExtractOptions): Promise<{ width: number; height: number }[] | null>
}
