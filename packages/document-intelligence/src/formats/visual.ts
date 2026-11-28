import type { Worker as TesseractWorker, Page as TesseractPage } from 'tesseract.js';
import {
  boundedSize,
  checkSignal,
  classifyText,
  localAssets,
  READER_LIMITS,
  type Box,
  type ExtractOptions,
  type SourceBlock,
} from './types.ts';

import { availablePrintScale, hasSmallPrint } from './print-scale.ts';
import { needsPaperDetection, fusePaperLines, readPaperRegions, readCroppedLine } from '../learned/paper.ts';
import { classifyFieldLabel } from '../fields/labels.ts';

export type Surface = HTMLCanvasElement | OffscreenCanvas;
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export function surface(width: number, height: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
export function context(canvas: Surface) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as Context | null;
  if (!ctx) throw new Error('This browser could not create the local document canvas.');
  return ctx;
}
export function release(canvas: Surface) {
  canvas.width = 1;
  canvas.height = 1;
}

function headerSize(bytes: Uint8Array) {
  if (bytes.length < 26) return;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0) === 0x89504e47) return [v.getUint32(16), v.getUint32(20)];
  if (v.getUint16(0) === 0x4749) return [v.getUint16(6, true), v.getUint16(8, true)];
  if (v.getUint16(0) === 0x424d) return [Math.abs(v.getInt32(18, true)), Math.abs(v.getInt32(22, true))];
  if (v.getUint32(8) === 0x57454250 && v.getUint32(12) === 0x56503858 && bytes.length >= 30) {
    const uint24 = (i: number) => bytes[i] + (bytes[i + 1] << 8) + (bytes[i + 2] << 16);
    return [1 + uint24(24), 1 + uint24(27)];
  }
  if (v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 < bytes.length && bytes[i] === 255;) {
      const marker = bytes[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker))
        return [v.getUint16(i + 7), v.getUint16(i + 5)];
      const length = v.getUint16(i + 2);
      if (length < 2) break;
      i += length + 2;
    }
  }
}
function allowedPixels(width: number, height: number) {
  if (width <= 0 || height <= 0 || width * height > READER_LIMITS.decodedPixels)
    throw new Error('Resize this image below 40 megapixels.');
}
export async function decodeRaster(bytes: Uint8Array, mime: string) {
  const dims = headerSize(bytes);
  if (dims) allowedPixels(dims[0], dims[1]);
  const blob = new Blob([bytes as BlobPart], { type: mime });
  let img: ImageBitmap | HTMLImageElement;
  try {
    if (typeof createImageBitmap !== 'undefined')
      img = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    else {
      const url = URL.createObjectURL(blob);
      try {
        const element = new Image();
        element.src = url;
        await element.decode();
        img = element;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  } catch {
    throw new Error('This browser could not decode the image. Export it as PNG or JPEG.');
  }
  try {
    allowedPixels(img.width, img.height);
    const size = boundedSize(img.width, img.height),
      canvas = surface(size.width, size.height),
      ctx = context(canvas);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    if ('close' in img) img.close();
  }
}

function interruptible<T>(
  task: Promise<T>,
  signal: AbortSignal | undefined,
  stop: () => void,
  seconds: number,
) {
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      cleanup();
      stop();
      reject(new DOMException('Document reading canceled.', 'AbortError'));
    };
    const timer = setTimeout(() => {
      cleanup();
      stop();
      reject(new Error('Local recognition timed out. Try a smaller, clearer image.'));
    }, seconds * 1000);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    task.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}

type PixelBox = { x: number; y: number; width: number; height: number };
type Line = { text: string; box: PixelBox; confidence: number; recognizer?: SourceBlock['recognizer'] };
type Word = {text:string; confidence:number; bbox:{x0:number;y0:number;x1:number;y1:number}};
/** Tesseract sometimes places two adjacent form columns in one line. Use gaps
 * and printed keys together. A wide space inside ordinary prose stays intact. */
export function formColumns(words:Word[],height:number):Line[] | undefined {
  if(words.length<2 || words.length>128)return;
  const groups:Word[][]=[];
  for(const word of words){
    if(!word.text.trim())continue;
    const group=groups.at(-1),previous=group?.at(-1);
    if(!group || (previous && word.bbox.x0-previous.bbox.x1>Math.max(8,height*.95)))groups.push([word]);
    else group.push(word);
  }
  if(groups.length<2 || groups.length>12)return;
  const texts=groups.map(group=>group.map(w=>w.text.trim()).join(' '));
  const marked=texts.filter(text=>/^\p{L}[^:：?]{0,44}[:：?](?:\s|$)/u.test(text)).length;
  if(marked<2 && !(groups.length===2 && classifyFieldLabel(texts[0],'dictionary')))return;
  return groups.map((group,i)=>{
    const x=Math.min(...group.map(w=>w.bbox.x0)), y=Math.min(...group.map(w=>w.bbox.y0));
    const right=Math.max(...group.map(w=>w.bbox.x1)),bottom=Math.max(...group.map(w=>w.bbox.y1));
    const length=group.reduce((n,w)=>n+w.text.length,0);
    const confidence=group.reduce((sum,w)=>sum+w.confidence*w.text.length,0)/length/100;
    return {text:texts[i],box:{x,y,width:right-x,height:bottom-y},confidence:Math.max(0,Math.min(1,confidence))};
  });
}
function textLines(page: TesseractPage): Line[] {
  return (page.blocks || [])
    .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
    .filter((l) => l.text.trim())
    .flatMap((l) => formColumns(l.words || [],l.bbox.y1-l.bbox.y0) ?? [{
      text: l.text.trim(),
      confidence: Math.min(1, Math.max(0, l.confidence / 100)),
      box: { x: l.bbox.x0, y: l.bbox.y0, width: l.bbox.x1 - l.bbox.x0, height: l.bbox.y1 - l.bbox.y0 },
    }]);
}
function normalized(b: PixelBox, width: number, height: number, extent: Box): Box {
  const x = (v: number) => extent[0] + Math.min(1, Math.max(0, v / width)) * (extent[2] - extent[0]);
  const y = (v: number) => extent[1] + Math.min(1, Math.max(0, v / height)) * (extent[3] - extent[1]);
  return [x(b.x), y(b.y), x(b.x + b.width), y(b.y + b.height)];
}
function utility(lines: Line[]) {
  return lines.reduce((total, line) => total + line.confidence ** 2 * line.text.replace(/\s/g, '').length, 0);
}

/** Verify every rendered pixel before declaring a page blank. Short strips bound
 * the extra memory and allow ordinary pages to exit on the first visible mark. */
export function isUniformSurface(canvas: Surface) {
  const ctx = context(canvas);
  let first: number | undefined;
  for (let y = 0; y < canvas.height; y += 48) {
    const {data} = ctx.getImageData(0, y, canvas.width, Math.min(48, canvas.height - y));
    const rgba = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
    first ??= rgba[0];
    for (const pixel of rgba) if (pixel !== first) return false;
  }
  return true;
}

/** One LSTM worker for a serial import. Call dispose when the batch (or reader) closes. */
export class VisualReader {
  private session?: Promise<TesseractWorker>;
  private worker?: TesseractWorker;
  private generation = 0;

  dispose() {
    this.generation++;
    void this.worker?.terminate();
    this.worker = undefined;
    this.session = undefined;
  }
  private open(options: ExtractOptions) {
    const generation = this.generation;
    if (this.session) return this.session;
    this.session = (async () => {
      const { createWorker, OEM } = await import('tesseract.js');
      const base = localAssets(options.assetBase);
      // Tesseract forwards language/core load errors to errorHandler. Some startup
      // paths leave its createWorker promise pending. Settle our own attempt on either signal.
      const worker = await new Promise<TesseractWorker>((resolve, reject) => {
        const fail = (error: unknown) => reject(error instanceof Error ? error : new Error(String(error || 'Could not start local recognition.')));
        void createWorker(options.language || 'eng', OEM.LSTM_ONLY, {
        workerPath: base + 'ocr/worker.min.js',
        corePath: base + 'ocr/',
        langPath: base + 'languages/',
        workerBlobURL: false,
        errorHandler: fail,
        cacheMethod: 'none',
        }).then(worker => {
          if (generation === this.generation) resolve(worker);
          else { void worker.terminate(); fail(new DOMException('Reader closed.', 'AbortError')); }
        }, fail);
      });
      this.worker = worker;
      return worker;
    })().catch(error => {
      if (generation === this.generation) this.dispose();
      throw error;
    });
    return this.session;
  }
  async read(
    canvas: Surface,
    page: number,
    options: ExtractOptions,
    warn: (s: string) => void,
    extent: Box = [0, 0, 1, 1],
  ) {
    checkSignal(options.signal);
    const output: SourceBlock[] = [];
    if (isUniformSurface(canvas)) {
      warn('Page ' + page + ' is uniformly blank and contains no legible text.');
      return output;
    }
    const worker = await interruptible(this.open(options), options.signal, () => this.dispose(), 90);
    const { PSM } = await import('tesseract.js');
    const recognize = async (mode: typeof PSM.AUTO | typeof PSM.SPARSE_TEXT, target:Surface = canvas) => {
      await worker.setParameters({ tessedit_pageseg_mode: mode, user_defined_dpi: '300' });
      const { data } = await worker.recognize(target as HTMLCanvasElement, {}, { blocks: true, text: true });
      return textLines(data);
    };
    const scale = availablePrintScale(canvas.width,canvas.height);
    let enlarged: Surface | undefined, lines: Line[];
    try {
      if (scale >= 1.4 && hasSmallPrint(context(canvas).getImageData(0,0,canvas.width,canvas.height))) {
        enlarged = surface(Math.round(canvas.width*scale),Math.round(canvas.height*scale));
        const ctx = context(enlarged);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas,0,0,enlarged.width,enlarged.height);
      }
      const target = enlarged ?? canvas;
      const firstMode = enlarged ? PSM.SPARSE_TEXT : PSM.AUTO;
      lines = await interruptible(recognize(firstMode,target),options.signal,() => this.dispose(),60);
      if (!lines.length || utility(lines) < 12) {
        const otherMode = firstMode === PSM.AUTO ? PSM.SPARSE_TEXT : PSM.AUTO;
        const other = await interruptible(recognize(otherMode,target),options.signal,() => this.dispose(),60);
        if (utility(other) > utility(lines)) lines = other;
      }
      if (enlarged) {
        const x = canvas.width / enlarged.width, y = canvas.height / enlarged.height;
        lines = lines.map(line => ({...line,box:{
          x:line.box.x*x,y:line.box.y*y,width:line.box.width*x,height:line.box.height*y,
        }}));
      }
    } finally { if (enlarged) release(enlarged); }
    checkSignal(options.signal);
    const photoRecovery = options.paperDetection !== false && (options.language || 'eng') === 'eng';
    if (lines.length >= 2 || options.handwriting || (photoRecovery && Math.min(canvas.width,canvas.height)>=100)) {
      try {
        const { readVisualDetails } = await import('../learned/index.ts');
        const pixels = context(canvas).getImageData(0, 0, canvas.width, canvas.height);
        let located = false;
        if (photoRecovery &&
            needsPaperDetection(pixels, lines, Boolean(options.handwriting))) {
          try {
            const patches = await readPaperRegions(pixels, localAssets(options.assetBase), Boolean(options.handwriting),
              message => warn('Page ' + page + ' · ' + message), options.signal, options.handwritingAdapter);
            if (patches.length) {
              lines = fusePaperLines(lines, patches);
              located = true;
            }
          } catch (error) {
            checkSignal(options.signal);
            warn('Page ' + page + ' · The paper text detector could not complete. The standard reader is available.');
          }
        }
        const result = await readVisualDetails(pixels, lines, {
          assetBase: localAssets(options.assetBase),
          signal: options.signal,
          handwriting: options.handwriting,
          candidateLimit: located ? 12 : 32,
          advancedLimit: located ? 0 : 2,
          handwritingAdapter: options.handwritingAdapter,
        });
        for (const message of result.warnings || []) warn('Page ' + page + ' · ' + message);
        for (const read of result.reads || []) {
          const match = lines.findIndex(
            (l) =>
              l.box.x === read.box.x &&
              l.box.y === read.box.y &&
              l.box.width === read.box.width &&
              l.box.height === read.box.height,
          );
          if (match >= 0) lines[match] = read;
          else lines.push(read);
        }
        const whole = options.handwriting && (options.language || 'eng') === 'eng'
          ? await readCroppedLine(pixels, lines, localAssets(options.assetBase), options.signal, options.handwritingAdapter)
          : undefined;
        if (whole) lines = [whole];
        for (const arrow of whole ? [] : result.connections || []) {
          if (!lines[arrow.from] || !lines[arrow.to]) continue;
          output.push({
            page,
            text: lines[arrow.from].text + ' → ' + lines[arrow.to].text,
            method: 'ocr',
            kind: 'diagram',
            confidence: Math.min(arrow.confidence, lines[arrow.from].confidence, lines[arrow.to].confidence),
            bbox: normalized(arrow.box, canvas.width, canvas.height, extent),
          });
        }
      } catch (error) {
        checkSignal(options.signal);
        warn(
          'Page ' +
            page +
            ' · Additional figure or handwriting recognition failed. ' +
            (error instanceof Error ? error.message : 'Review the original.'),
        );
      }
    }
    for (const line of lines)
      output.push({
        page,
        text: line.text,
        kind: classifyText(line.text),
        method: 'ocr',
        recognizer: line.recognizer || 'tesseract',
        confidence: line.confidence,
        bbox: normalized(line.box, canvas.width, canvas.height, extent),
      });
    if (!lines.length)
      warn('Page ' + page + ' contains no legible text. Review the image or enter its steps manually.');
    else if (lines.some((l) => l.confidence < 0.65))
      warn('Some text on page ' + page + ' has low recognition confidence. Check it against the original.');
    return output;
  }
}
