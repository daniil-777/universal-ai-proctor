import type { HandwritingAdapter } from '../learned/index.ts';

/** All coordinates are relative to the top-left of the cited page, normalized to 0–1. */
export type Box = [number, number, number, number];
export type BlockKind = 'text' | 'heading' | 'list' | 'table' | 'caption' | 'diagram';
export type SourceBlock = {
  page: number;
  text: string;
  kind: BlockKind;
  method: 'native' | 'ocr';
  recognizer?: 'tesseract' | 'pp-ocrv5' | 'trocr';
  /** Native semantics disambiguate executable nodes and form labels from ordinary prose. */
  role?: 'activity'|'field-label'|'form-field'|'procedure-step'|'procedure-detail'|'procedure-check'|'procedure-prerequisite'|'figure-text';
  stepNumber?: number;
  /** Verbatim named/expression guard before conversion to diagram label syntax. */
  sourceCondition?: string;
  bbox?: Box;
  confidence?: number;
  cells?: string[];
  /** A native, named value from a PDF widget or an explicit HTML field association. */
  formField?: {label:string;value:string;origin?:'pdf'|'html';name?:string;labelSource?:'caption'|'accessibility'|'machine-id'};
};

export type ExtractedDocument = {
  name: string;
  /** PDF page, presentation slide or spreadsheet sheet. Flow documents use explicit breaks. */
  pages: number;
  blocks: SourceBlock[];
  warnings: string[];
};

export type OcrLanguage = 'eng' | 'deu' | 'fra' | 'ita' | 'spa';
export type ExtractOptions = {
  /** Same-origin directory populated by the package's prepare-assets command. */
  assetBase?: string;
  language?: OcrLanguage;
  /** Run the additional local recognizer on low-confidence handwriting candidates. */
  handwriting?: boolean;
  handwritingAdapter?: HandwritingAdapter;
  /** Enable automatic recovery of difficult paper photographs. Frame sampling disables this pass. */
  paperDetection?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: { page: number; pages: number; phase: 'reading' | 'recognizing' }) => void;
};

export const READER_LIMITS = Object.freeze({
  bytes: 24 * 1024 * 1024,
  pages: 40,
  textBytes: 2 * 1024 * 1024,
  blocks: 6000,
  textChars: 400_000,
  lineChars: 6000,
  decodedPixels: 40_000_000,
  renderPixels: 3_500_000,
  rasterSide: 2300,
  embeddedImages: 18,
  archiveEntries: 2000,
  archiveBytes: 64 * 1024 * 1024,
  xmlBytes: 5 * 1024 * 1024,
});

export function checkSignal(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Document reading canceled.', 'AbortError');
}

export function classifyText(text: string): BlockKind {
  if (/^\s{0,3}#{1,6}\s/.test(text)) return 'heading';
  if (/^(?:fig(?:ure)?\.?|abb\.|illustration|diagram|table|tableau)\s*\d+\s*[:.\s–-]/iu.test(text))
    return 'caption';
  if (/(?:→|--?>|⟶|⇒)/u.test(text)) return 'diagram';
  if (/^(?:[-*•☐✓]|\d+(?:\.\d+)*[.)]|(?:step|stage|phase|schritt|étape|passo)\s*\d+)[\s:.)-]+/iu.test(text))
    return 'list';
  return 'text';
}

/** Bound output at insertion time so even many short XML rows cannot exhaust a tab. */
export class SourceBuilder {
  readonly result: ExtractedDocument;
  private chars = 0;
  constructor(name: string) {
    this.result = { name, pages: 1, blocks: [], warnings: [] };
  }
  get full() {
    return this.result.blocks.length >= READER_LIMITS.blocks || this.chars >= READER_LIMITS.textChars;
  }
  warn(message: string) {
    if (!this.result.warnings.includes(message)) this.result.warnings.push(message);
  }
  setPages(count: number) {
    this.result.pages = Math.max(this.result.pages, count);
    if (count > READER_LIMITS.pages)
      this.warn('Only the first ' + READER_LIMITS.pages + ' pages, slides, or sheets were read.');
  }
  add(block: SourceBlock) {
    if (this.full) {
      this.warn('The text limit was reached. Later content needs review.');
      return;
    }
    if (block.page > READER_LIMITS.pages) return;
    const sanitize = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000e-\u001f]/gu, '');
    const cells = block.cells?.map(sanitize);
    const formField = block.formField && {...block.formField,label:sanitize(block.formField.label),value:sanitize(block.formField.value)};
    const clean = cells ? cells.join('\t') : formField ? formField.label + ': ' + formField.value : sanitize(block.text).trim();
    if (!clean.trim()) return;
    const available = Math.min(READER_LIMITS.lineChars, READER_LIMITS.textChars - this.chars);
    // Keep structured data and its citable serialization atomic. A partial row can
    // otherwise lose a prerequisite while its uncited cells still reach the graph.
    if ((cells || formField) && (clean.length > available || (cells?.length ?? 0) > 256)) {
      this.warn('An oversized table row or form field was omitted. Review it in the original document.');
      return;
    }
    const text = clean.slice(0, available);
    if (text.length < clean.length)
      this.warn('A long passage was shortened. Check it in the original document.');
    this.result.blocks.push({ ...block, text, ...(cells && {cells}), ...(formField && {formField}) });
    this.chars += text.length;
  }
  native(page: number, text: string, kind = classifyText(text.trim()), cells?: string[]) {
    this.add({
      page,
      kind,
      method: 'native',
      text,
      ...(cells && { cells }),
    });
  }
}

export function localAssets(base?: string) {
  const origin = globalThis.location?.origin;
  if (!origin || origin === 'null')
    throw new Error('Open this reader from a local or HTTPS web application.');
  const url = new URL(base || 'document-readers/', globalThis.document?.baseURI || globalThis.location.href);
  if (url.origin !== origin || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Document reader assets must be served by this application.');
  }
  url.search = '';
  url.hash = '';
  return url.href.replace(/\/?$/, '/');
}

export function boundedSize(width: number, height: number) {
  if (![width, height].every((n) => Number.isFinite(n) && n >= 1))
    throw new Error('This image has invalid dimensions.');
  const scale = Math.min(
    1,
    READER_LIMITS.rasterSide / Math.max(width, height),
    Math.sqrt(READER_LIMITS.renderPixels / (width * height)),
  );
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
