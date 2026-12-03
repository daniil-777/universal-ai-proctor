import { decodeText, readText } from './text.ts';
import {
  checkSignal,
  READER_LIMITS,
  SourceBuilder,
  type ExtractOptions,
  type ExtractedDocument,
} from './types.ts';
import type { VisualReader } from './visual.ts';
export type { Box, SourceBlock, BlockKind, OcrLanguage, ExtractedDocument, ExtractOptions } from './types.ts';
export { READER_LIMITS } from './types.ts';

const textTypes = new Set(['.txt', '.text', '.md', '.markdown', '.csv', '.tsv', '.mmd', '.mermaid']);
const officeTypes = new Set(['.docx', '.pptx', '.xlsx', '.odt', '.odp', '.ods']);
const markupTypes = new Set(['.bpmn', '.drawio', '.svg', '.html', '.htm', '.xhtml', '.dita']);
const imageTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.avif': 'image/avif',
};
export const DOCUMENT_ACCEPT = [
  ...textTypes,
  '.pdf',
  ...officeTypes,
  ...markupTypes,
  ...Object.keys(imageTypes),
].join(',');

function fileType(name: string, type: string, bytes: Uint8Array): { ext: string; mime?: string } {
  const ext = name.match(/\.[a-z0-9]+$/iu)?.[0].toLowerCase() || '';
  const mime = type.split(';', 1)[0].trim().toLowerCase();
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  if (start.startsWith('%PDF-')) return { ext: '.pdf' };
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return { ext: '.png', mime: 'image/png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { ext: '.jpg', mime: 'image/jpeg' };
  if (start.startsWith('II*\0') || start.startsWith('MM\0*')) return { ext: '.tif', mime: 'image/tiff' };
  if (start.startsWith('GIF8')) return { ext: '.gif', mime: 'image/gif' };
  if (start.startsWith('RIFF') && start.slice(8) === 'WEBP') return { ext: '.webp', mime: 'image/webp' };
  if (start.startsWith('PK\x03\x04') && !officeTypes.has(ext)) return { ext: '.office' };
  if (ext in imageTypes) return { ext, mime: imageTypes[ext] };
  // Image types outside this list can refer to internet resources (for example SVG).
  if (Object.values(imageTypes).includes(mime)) return { ext, mime };
  if (mime === 'application/pdf') return { ext: '.pdf' };
  if (!ext) {
    // Camera/share sheets and generated Files can supply a media type without a suffix.
    const typed: Record<string, string> = {
      'text/plain': '.txt', 'text/markdown': '.md', 'text/csv': '.csv',
      'text/tab-separated-values': '.tsv', 'text/html': '.html',
      'application/xhtml+xml': '.xhtml', 'image/svg+xml': '.svg',
    };
    if (typed[mime]) return { ext: typed[mime] };
  }
  return { ext };
}
function isTiff(mime: string | undefined) {
  return mime === 'image/tiff';
}
function checkFile(file: File, signal?: AbortSignal) {
  checkSignal(signal);
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > READER_LIMITS.bytes)
    throw new Error('The file exceeds 24 MiB. Split the document or resize the image.');
}

async function extract(
  file: File,
  options: ExtractOptions,
  getVisual: () => Promise<VisualReader>,
  prepared?: Uint8Array,
): Promise<ExtractedDocument> {
  checkFile(file, options.signal);
  const result = new SourceBuilder(file.name),
    bytes = prepared ?? new Uint8Array(await file.arrayBuffer());
  checkSignal(options.signal);
  const { ext, mime } = fileType(file.name, file.type, bytes);
  options.onProgress?.({ page: 1, pages: 1, phase: 'reading' });
  if (textTypes.has(ext)) readText(bytes, ext, result, options.signal);
  else if (['.htm','.html','.xhtml'].includes(ext)) {
    const {readHtml} = await import('./html.ts');
    readHtml(decodeText(bytes,result),result,options.signal);
  } else if (ext === '.dita') {
    const {readDita} = await import('./dita.ts');
    readDita(decodeText(bytes,result),result,options.signal);
  }
  else if (markupTypes.has(ext)) {
    const { readMarkup } = await import('./diagram.ts');
    readMarkup(decodeText(bytes, result), ext, result, options.signal);
  } else if (ext === '.pdf') {
    const { readPdf } = await import('./pdf.ts');
    await readPdf(bytes, result, options, await getVisual());
  } else if (mime || officeTypes.has(ext) || ext === '.office') {
    const recognize = async (data: Uint8Array, name: string, page: number, embedded: boolean) => {
      const { decodeRaster, release } = await import('./visual.ts');
      const reader = await getVisual(),
        kind = fileType(name, embedded ? '' : file.type, data);
      const collect = async (canvas: Awaited<ReturnType<typeof decodeRaster>>, n: number, total: number) => {
        checkSignal(options.signal);
        if (!embedded) result.setPages(total);
        const at = embedded ? page : n;
        options.onProgress?.({ page: at, pages: result.result.pages, phase: 'recognizing' });
        const blocks = await reader.read(canvas, at, options, (s) => result.warn(s));
        // Pixel coordinates of embedded Office images belong to the figure, not its physical page.
        for (const block of blocks) {
          if (embedded) delete block.bbox;
          result.add(block);
        }
      };
      if (isTiff(kind.mime)) return (await import('./tiff.ts')).readTiff(data, collect, options.signal);
      const canvas = await decodeRaster(data, kind.mime || '');
      try {
        await collect(canvas, page, 1);
      } finally {
        release(canvas);
      }
    };
    if (mime) await recognize(bytes, file.name, 1, false);
    else {
      const { readOffice } = await import('./office.ts');
      await readOffice(bytes, result, options, (data, name, page) => recognize(data, name, page, true));
    }
  } else
    throw new Error('Unsupported document format. Export it as PDF, DOCX, a supported image, or UTF-8 text.');
  checkSignal(options.signal);
  if (!result.result.blocks.length)
    result.warn('No readable source text was found. Add a clearer copy or enter the steps manually.');
  return result.result;
}

/** Reuse one OCR model across serial files. A reader has one language and processes one file at a time. */
export function createDocumentReader(options: ExtractOptions = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) cancel();
  else options.signal?.addEventListener('abort', cancel, { once: true });
  const activeOptions = { ...options, signal: controller.signal };
  let visual: Promise<VisualReader> | undefined,
    busy = false,
    disposed = false;
  return {
    async read(file: File, prepared?: Uint8Array, purpose: 'document' | 'frame' = 'document') {
      if (prepared && prepared.byteLength !== file.size) throw new Error('The prepared bytes do not match the file size.');
      if (disposed) throw new Error('This document reader is closed.');
      if (busy) throw new Error('Await the current document before reading the next one.');
      busy = true;
      try {
        return await extract(
          file,
          purpose === 'frame' ? {...activeOptions,paperDetection:false} : activeOptions,
          () => (visual ??= import('./visual.ts').then(({ VisualReader }) => new VisualReader())),
          prepared,
        );
      } finally {
        busy = false;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancel();
      options.signal?.removeEventListener('abort', cancel);
      // The read promise already reports a failed dynamic import.
      if (visual)
        void visual.then(
          (v) => v.dispose(),
          () => {},
        );
    },
  };
}
export async function extractDocument(file: File, options: ExtractOptions = {}) {
  const reader = createDocumentReader(options);
  try {
    return await reader.read(file);
  } finally {
    reader.dispose();
  }
}

/**
 * The page sizes of a PDF in points (1/72 inch), rotation applied, so that the normalized block boxes can be stated in
 * the page's own units. Null for every other kind of file.
 */
export async function documentPageSizes(
  file: File,
  options: ExtractOptions = {},
): Promise<{ width: number; height: number }[] | null> {
  checkFile(file, options.signal);
  const bytes = new Uint8Array(await file.arrayBuffer()),
    { ext } = fileType(file.name, file.type, bytes);
  if (ext !== '.pdf') return null;
  return (await import('./pdf.ts')).pdfPageSizes(bytes, options);
}

/** Return a bounded image for citation highlighting or local model inspection. Page numbers start at 1. */
export async function previewDocumentPage(
  file: File,
  page: number,
  options: ExtractOptions = {},
): Promise<Blob | null> {
  checkFile(file, options.signal);
  if (!Number.isInteger(page) || page < 1 || page > READER_LIMITS.pages) return null;
  const bytes = new Uint8Array(await file.arrayBuffer()),
    { ext, mime } = fileType(file.name, file.type, bytes);
  checkSignal(options.signal);
  if (!mime && ext !== '.pdf') return null;
  const { release, decodeRaster } = await import('./visual.ts');
  const encode = async (canvas: Awaited<ReturnType<typeof decodeRaster>>) => {
    if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' });
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not create the page preview.'))),
        'image/png',
      ),
    );
  };
  if (isTiff(mime)) {
    let preview: Blob | null = null;
    await (
      await import('./tiff.ts')
    ).readTiff(
      bytes,
      async (canvas, n) => {
        if (n === page) preview = await encode(canvas);
      },
      options.signal,
      page,
    );
    return preview;
  }
  const canvas =
    ext === '.pdf'
      ? await (await import('./pdf.ts')).previewPdf(bytes, page, options)
      : page === 1
        ? await decodeRaster(bytes, mime!)
        : null;
  if (!canvas) return null;
  try {
    checkSignal(options.signal);
    return await encode(canvas);
  } finally {
    release(canvas);
  }
}
