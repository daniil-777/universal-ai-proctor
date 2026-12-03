import type { PDFDocumentProxy, PDFPageProxy, TextItem } from 'pdfjs-dist/types/src/display/api';
import { hasNumberedHeading, nativeLines, readingOrder } from './layout.ts';
import {
  checkSignal,
  localAssets,
  READER_LIMITS,
  SourceBuilder,
  type Box,
  type ExtractOptions,
  type SourceBlock,
} from './types.ts';
import { context, release, surface, type Surface, type VisualReader } from './visual.ts';

/** PDF.js' DOM canvas factory cannot allocate intermediate images in a worker. */
class CanvasFactory {
  create(width: number, height: number) {
    if (width * height > READER_LIMITS.decodedPixels)
      throw new Error('A PDF image exceeds the raster limit.');
    const canvas = surface(width, height);
    return { canvas, context: context(canvas) };
  }
  reset(entry: { canvas: Surface }, width: number, height: number) {
    if (width * height > READER_LIMITS.decodedPixels)
      throw new Error('A PDF image exceeds the raster limit.');
    entry.canvas.width = width;
    entry.canvas.height = height;
  }
  getNoAlphaContext(canvas: Surface) {
    return context(canvas);
  }
  destroy(entry: { canvas: Surface | null; context: unknown }) {
    if (entry.canvas) release(entry.canvas);
    entry.canvas = null;
    entry.context = null;
  }
}

async function withPdf<T>(
  bytes: Uint8Array,
  options: ExtractOptions,
  read: (doc: PDFDocumentProxy) => Promise<T>,
) {
  checkSignal(options.signal);
  const { getDocument, PDFWorker, VerbosityLevel } = await import('pdfjs-dist');
  const base = localAssets(options.assetBase) + 'pdf/';
  const port = new Worker(base + 'pdf.worker.min.mjs', { type: 'module' });
  const worker = PDFWorker.create({ port });
  const task = getDocument({
    data: bytes,
    worker,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    iccUrl: base + 'iccs/',
    wasmUrl: base + 'wasm/',
    standardFontDataUrl: base + 'standard_fonts/',
    useWorkerFetch: true,
    useSystemFonts: false,
    disableFontFace: !globalThis.document,
    maxImageSize: READER_LIMITS.decodedPixels,
    CanvasFactory,
    canvasMaxAreaInBytes: 4 * READER_LIMITS.renderPixels,
    enableXfa: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  let onAbort: () => void, onError: () => void, timer: ReturnType<typeof setTimeout>;
  const interrupt = new Promise<never>((_, reject) => {
    onAbort = () => reject(new DOMException('Document reading canceled.', 'AbortError'));
    onError = () =>
      reject(new Error('The local PDF reader failed to load. Check the installed reader assets.'));
    timer = setTimeout(
      () => reject(new Error('Opening this PDF exceeded the local reader time limit.')),
      45_000,
    );
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
    port.addEventListener('error', onError, { once: true });
  });
  let opened = false;
  try {
    const doc = await Promise.race([task.promise, interrupt]);
    opened = true;
    clearTimeout(timer!);
    return await Promise.race([read(doc), interrupt]);
  } catch (error) {
    checkSignal(options.signal);
    if (error instanceof Error && error.name === 'PasswordException')
      throw new Error('This PDF is encrypted. Open an unlocked copy on your device.');
    throw error;
  } finally {
    clearTimeout(timer!);
    options.signal?.removeEventListener('abort', onAbort!);
    port.removeEventListener('error', onError!);
    // A missing script cannot acknowledge a PDF.js Terminate message.
    const closing = task.destroy().catch(() => {});
    if (opened) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        closing,
        new Promise((resolve) => {
          timer = setTimeout(resolve, 750);
        }),
      ]);
      clearTimeout(timer);
    }
    worker.destroy();
    port.terminate();
  }
}

async function render(page: PDFPageProxy, signal?: AbortSignal) {
  const view = page.getViewport({ scale: 1 });
  const scale = Math.min(
    3.2,
    READER_LIMITS.rasterSide / Math.max(view.width, view.height),
    Math.sqrt(READER_LIMITS.renderPixels / (view.width * view.height)),
  );
  const viewport = page.getViewport({ scale }),
    canvas = surface(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const task = page.render({
    canvas: canvas as HTMLCanvasElement,
    viewport,
    background: 'white',
    intent: 'print',
  });
  const cancel = () => task.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  try {
    await task.promise;
    return canvas;
  } catch (error) {
    release(canvas);
    checkSignal(signal);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
/** Page sizes in PDF points (1/72 inch) at scale 1 with each page's rotation applied, up to the reader's page limit. */
export function pdfPageSizes(bytes: Uint8Array, options: ExtractOptions) {
  return withPdf(bytes, options, async (doc) => {
    const sizes: { width: number; height: number }[] = [];
    for (let number = 1; number <= Math.min(doc.numPages, READER_LIMITS.pages); number++) {
      checkSignal(options.signal);
      const { width, height } = (await doc.getPage(number)).getViewport({ scale: 1 });
      sizes.push({ width, height });
    }
    return sizes;
  });
}
export function previewPdf(bytes: Uint8Array, number: number, options: ExtractOptions) {
  return withPdf(bytes, options, async (doc) =>
    number > doc.numPages ? null : render(await doc.getPage(number), options.signal),
  );
}

type Matrix = [number, number, number, number, number, number];
function multiply([a, b, c, d, e, f]: Matrix, [A, B, C, D, E, F]: Matrix): Matrix {
  return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

/** Raster placements in PDF are a transformed unit square, including nested Form XObjects. */
async function figures(page: PDFPageProxy) {
  const { OPS } = await import('pdfjs-dist');
  const { fnArray, argsArray } = await page.getOperatorList();
  const viewport = page.getViewport({ scale: 1 }),
    boxes: Box[] = [],
    stack: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0],
    paths = 0,
    stripArea = 0,
    repeatedRaster = false;
  for (let i = 0; i < Math.min(fnArray.length, 120_000); i++) {
    const fn = fnArray[i],
      args = argsArray[i];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (fn === OPS.paintFormXObjectBegin && args?.[0]?.length === 6) matrix = multiply(matrix, args[0]);
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd)
      matrix = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform && args?.length === 6) matrix = multiply(matrix, args as Matrix);
    else if (fn === OPS.constructPath) paths++;
    else if (fn === OPS.paintImageXObjectRepeat || fn === OPS.paintInlineImageXObjectGroup)
      repeatedRaster = true;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const [a, b, c, d, e, f] = matrix;
      const points = [
        [e, f],
        [a + e, b + f],
        [c + e, d + f],
        [a + c + e, b + d + f],
      ].map(([x, y]) => viewport.convertToViewportPoint(x, y));
      const xs = points.map((p) => Math.min(1, Math.max(0, p[0] / viewport.width)));
      const ys = points.map((p) => Math.min(1, Math.max(0, p[1] / viewport.height)));
      const box: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const area = (box[2] - box[0]) * (box[3] - box[1]);
      if (area >= 0.027) boxes.push(box);
      else stripArea += area;
    }
  }
  return { boxes, paths, tiled: stripArea > 0.22 || repeatedRaster };
}
/** Recover values that PDF text operators omit. Work only from visible widget data.
 * PDF actions, appearance scripts, hidden widgets and password fields play no role. */
type ResolveCaption = (name:string)=>Promise<{label:string;source:'caption'|'accessibility'}|undefined>;
async function filledWidgets(page:PDFPageProxy, number:number,lookup:ResolveCaption):Promise<(SourceBlock & {bbox:Box})[]> {
  const view=page.getViewport({scale:1});
  const annotations=await page.getAnnotations({intent:'display'});
  const fields:(SourceBlock & {bbox:Box})[]=[];
  for(const item of annotations.slice(0,READER_LIMITS.blocks)) {
    if(item.subtype!=='Widget' || item.password || item.hidden || item.noView ||
      (item.annotationFlags & (1|2|32)) || !['Tx','Ch','Btn'].includes(item.fieldType)) continue;
    if(item.fieldType==='Btn' && (item.pushButton || !item.fieldValue || item.fieldValue==='Off' ||
      (item.radioButton && item.buttonValue!==item.fieldValue))) continue;
    const raw=item.fieldValue;
    const visibleValue=(v:string):string=>item.fieldType==='Ch' ?
      (item.options?.find((option:{exportValue:string})=>option.exportValue===v)?.displayValue || v) : v;
    const value=(Array.isArray(raw) ? raw.filter((v):v is string=>typeof v==='string').map(visibleValue).join(', ') : typeof raw==='string' ? visibleValue(raw) : '').trim();
    if(!value || !Array.isArray(item.rect) || item.rect.length!==4) continue;
    const name=String(item.fieldName || '').trim(),tooltip=String(item.alternativeText || '').trim();
    const opaque=!tooltip && /(?:\[\d+\]|(?:^|\.)(?:f\d+_|text(?:field)?[ _-]?\d|field[ _-]?\d))/iu.test(name);
    const authored=opaque ? await lookup(name) : undefined;
    const label=tooltip || authored?.label || name;
    if(!label)continue;
    const [x1,y1]=view.convertToViewportPoint(item.rect[0],item.rect[1]);
    const [x2,y2]=view.convertToViewportPoint(item.rect[2],item.rect[3]);
    const bound=(v:number)=>Math.max(0,Math.min(1,v));
    const bbox:Box=[bound(Math.min(x1,x2)/view.width),bound(Math.min(y1,y2)/view.height),bound(Math.max(x1,x2)/view.width),bound(Math.max(y1,y2)/view.height)];
    fields.push({page:number,kind:'text',method:'native',role:'form-field',text:label+': '+value,bbox,
      formField:{label,value,origin:'pdf',...(opaque && {name,labelSource:authored?.source || 'machine-id'})}});
  }
  return fields;
}
function duplicate(candidate: SourceBlock, natives: SourceBlock[]) {
  if (!candidate.bbox) return false;
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const text = plain(candidate.text);
  return (
    !!text &&
    natives.some((n) => {
      if (!n.bbox || !(plain(n.text).includes(text) || text.includes(plain(n.text)))) return false;
      const a = n.bbox,
        b = candidate.bbox!;
      const intersection =
        Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
        Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
      return intersection > 0.25 * Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
    })
  );
}

export function readPdf(
  bytes: Uint8Array,
  result: SourceBuilder,
  options: ExtractOptions,
  visual: VisualReader,
) {
  return withPdf(bytes, options, async (doc) => {
    result.setPages(doc.numPages);
    let captions: Promise<ResolveCaption> | undefined;
    const lookup:ResolveCaption = async name => {
      captions ??= (async ():Promise<ResolveCaption>=>{
        const {info}=await doc.getMetadata();
        if(!(info as {IsXFAPresent?:boolean})?.IsXFAPresent)return async()=>undefined;
        const {readTemplateLabels,findTemplateLabel}=await import('./xfa-labels.ts');
        const labels=await readTemplateLabels(await doc.getData(),options.signal);
        return async key=>findTemplateLabel(labels,key);
      })().catch(()=>{ checkSignal(options.signal); result.warn('Some form captions need review against the printed page.'); return async()=>undefined; });
      return (await captions)(name);
    };
    for (let number = 1; number <= Math.min(doc.numPages, READER_LIMITS.pages); number++) {
      checkSignal(options.signal);
      if (result.full) {
        result.warn('The text limit was reached. Later pages need review.');
        return;
      }
      options.onProgress?.({ page: number, pages: doc.numPages, phase: 'reading' });
      let page: PDFPageProxy | undefined, canvas: Surface | undefined;
      const pageBlocks: SourceBlock[] = [];
      try {
        page = await doc.getPage(number);
        const contents = await page.getTextContent();
        const items = contents.items.filter((i): i is TextItem => 'str' in i);
        if (items.length > 25_000)
          result.warn('Page ' + number + ' exceeds the supported text-item count. Later text needs review.');
        const positionedText = nativeLines(items.slice(0, 25_000), page.getViewport({ scale: 1 }), number);
        // Embedded fonts sometimes map visible glyphs to replacement/private-use characters.
        // Keep usable native passages and give the rendered appearance its own OCR pass.
        const natives = positionedText.filter((block) => {
          const bad = block.text.match(/[\uFFFD\uE000-\uF8FF]/gu)?.length || 0;
          return !bad || bad / block.text.trim().length < 0.2;
        });
        const unmapped = natives.length !== positionedText.length;
        if (unmapped)
          result.warn(
            'Some characters on page ' + number + ' lack a text mapping. Check their visual reading.',
          );
        // Keep positioned text even if a malformed annotation cannot be decoded.
        pageBlocks.push(...natives);
        const widgets=await filledWidgets(page,number,lookup).catch(()=>{
          result.warn('Some form fields on page ' + number + ' could not be read.'); return [];
        });
        // A form often prints a widget's label beside it as independent PDF text.
        // Retain that text for inspection without appending it to a prior stage.
        const widgetRows=new Map<string,Box[]>();
        const labelKey=(s:string)=>s.trim().replace(/[:：]$/u,'').trim().toLocaleLowerCase();
        for(const widget of widgets){
          const key=labelKey(widget.formField!.label);
          if (!widgetRows.has(key)) widgetRows.set(key,[]);
          widgetRows.get(key)!.push(widget.bbox);
        }
        for(const block of natives) {
          const mid=(block.bbox[1]+block.bbox[3])/2;
          const label = block.bbox;
          const isCaption = widgetRows.get(labelKey(block.text))?.some(widget => {
            if (mid >= widget[1] - .012 && mid <= widget[3] + .012) return true;
            // A stacked caption must sit directly above this control in the same column.
            const gap = widget[1] - label[3];
            return gap >= 0 && gap <= Math.min(.026, 1.6 * (label[3] - label[1])) &&
              label[0] >= widget[0] - .015 && label[2] <= widget[2] + .015;
          });
          if (isCaption) block.role = 'field-label';
        }
        natives.push(...widgets);
        pageBlocks.push(...widgets);
        const { boxes, paths, tiled } = await figures(page);
        const chars = natives.reduce((n, b) => n + b.text.length, 0);
        const vectorDiagram =
          natives.length >= 2 && natives.length <= 32 && paths >= 4 && chars / natives.length < 35;
        const fullPage =
          !natives.length || (boxes.length && chars < 50) || vectorDiagram || tiled || unmapped;
        if (!fullPage && !boxes.length) continue;
        const regions: Box[] = fullPage ? [[0, 0, 1, 1]] : boxes.slice(0, 5);
        if (!fullPage && boxes.length > 5)
          result.warn('Only the first five embedded figures on page ' + number + ' were read.');
        options.onProgress?.({ page: number, pages: doc.numPages, phase: 'recognizing' });
        canvas = await render(page, options.signal);
        for (const box of regions) {
          checkSignal(options.signal);
          let crop: Surface = canvas;
          if (!fullPage) {
            const x = Math.floor(box[0] * canvas.width),
              y = Math.floor(box[1] * canvas.height);
            const w = Math.max(1, Math.ceil(box[2] * canvas.width) - x),
              h = Math.max(1, Math.ceil(box[3] * canvas.height) - y);
            crop = surface(w, h);
            context(crop).drawImage(canvas, x, y, w, h, 0, 0, w, h);
          }
          try {
            const blocks = await visual.read(crop, number, options, (s) => result.warn(s), box);
            for (const block of blocks) if (!duplicate(block, natives)) pageBlocks.push(block);
          } finally {
            if (crop !== canvas) release(crop);
          }
        }
      } catch (error) {
        checkSignal(options.signal);
        result.warn(
          'Page ' +
            number +
            ' could only be read in part. ' +
            (error instanceof Error ? error.message : 'Review the original.'),
        );
      } finally {
        // OCR inserts may be above native text. Merge both streams in page order before building stages.
        const mixed =
          pageBlocks.some((b) => b.method === 'native') && pageBlocks.some((b) => b.method === 'ocr');
        const positioned = (b: SourceBlock): b is SourceBlock & { bbox: Box } => Boolean(b.bbox);
        if (mixed && pageBlocks.some(hasNumberedHeading)) {
          for (const block of pageBlocks) if (block.method==='ocr' && block.kind==='text') block.role='figure-text';
        }
        const ordered = (mixed || pageBlocks.some(b=>b.formField)) && pageBlocks.every(positioned) ? readingOrder(pageBlocks) : pageBlocks;
        for (const block of ordered) result.add(block);
        if (canvas) release(canvas);
        page?.cleanup();
      }
    }
  });
}
