import { ALPHABET } from './alphabet.ts';
import { clampBox, luma, resampleLine, type PixelBox, type Raster } from './pixels.ts';

const HEIGHT = 48;
const MAX_WIDTH = 1600;
const MODEL_BYTES = 7848423;
const MODEL_HASH = 'b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f';

/** Same aspect-preserving BGR normalization as the published PP-OCRv5 line recognizer. */
export function prepareLine(image: Raster, source: PixelBox) {
  const box = clampBox(source, image);
  if (!box || box.width / box.height > MAX_WIDTH / HEIGHT) return;
  const contentWidth = Math.max(1, Math.ceil((HEIGHT * box.width) / box.height));
  const width = Math.max(320, Math.ceil(contentWidth / 8) * 8);
  // Right padding stays zero after normalization, as in the upstream resize transform.
  const values = resampleLine(image, box, contentWidth, HEIGHT, width, true);
  return { values, shape: [1, 3, HEIGHT, width] };
}

/** A domain-specific adjustment fitted by the local CTC training command. */
export interface HandwritingAdapter {
  version: 1;
  model: 'en_PP-OCRv5_mobile_rec';
  logBias: readonly number[];
}
export function validateHandwritingAdapter(value: HandwritingAdapter) {
  if (
    !value ||
    value.version !== 1 ||
    value.model !== 'en_PP-OCRv5_mobile_rec' ||
    !Array.isArray(value.logBias) ||
    value.logBias.length !== ALPHABET.length ||
    !value.logBias.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.5)
  )
    throw new Error(
      'The handwriting adapter needs one bounded bias per character in the pinned English model.',
    );
  return value;
}

/** Collapse repeated timesteps, keeping repeated letters separated by a CTC blank. */
export function decodeLine(probabilities: Float32Array, classes: number, logBias?: readonly number[]) {
  if (classes !== ALPHABET.length || probabilities.length % classes)
    throw new Error('Unexpected handwriting model alphabet.');
  let text = '';
  let probabilitySum = 0;
  let emitted = 0;
  let previous = -1;
  const scale = logBias?.map(Math.exp);
  for (let start = 0; start < probabilities.length; start += classes) {
    let best = 0;
    let score = -Infinity;
    let adjustedMass = 0;
    for (let i = 0; i < classes; i++) {
      const value = probabilities[start + i] * (scale?.[i] ?? 1);
      if (scale) adjustedMass += value;
      if (value > score) {
        best = i;
        score = value;
      }
    }
    if (best && best !== previous) {
      text += ALPHABET[best];
      probabilitySum += scale ? score / adjustedMass : score;
      emitted++;
    }
    previous = best;
  }
  return { text: text.trim(), confidence: emitted ? probabilitySum / emitted : 0 };
}

/** Find isolated horizontal text rows when the primary OCR found no words. This intentionally omits crowded regions. */
export function segmentLines(image: Raster, threshold: number): PixelBox[] {
  const stride = Math.max(1, Math.ceil(Math.max(image.width, image.height) / 1800));
  const rows: PixelBox[] = [];
  const minInk = Math.max(2, Math.floor((image.width / stride) * 0.002));
  let left = image.width,
    right = 0,
    first = -1,
    last = -1,
    dots = 0;
  const finish = () => {
    if (first < 0) return;
    const height = last - first + stride;
    const width = right - left + stride;
    const density = (dots * stride * stride) / (height * width);
    if (
      height >= 6 &&
      width > 1.25 * height &&
      width / height <= MAX_WIDTH / HEIGHT &&
      density > 0.035 &&
      density < 0.62
    ) {
      const box = clampBox({ x: left, y: first, width, height }, image, Math.max(2, height * 0.12));
      if (box) rows.push(box);
    }
    first = -1;
    left = image.width;
    right = 0;
    dots = 0;
  };
  for (let y = 0; y < image.height; y += stride) {
    let rowLeft = image.width,
      rowRight = 0,
      count = 0;
    for (let x = 0; x < image.width; x += stride) {
      if (luma(image, x, y) <= threshold) {
        rowLeft = Math.min(rowLeft, x);
        rowRight = x;
        count++;
      }
    }
    if (count >= minInk) {
      if (first < 0) first = y;
      last = y;
      left = Math.min(left, rowLeft);
      right = Math.max(right, rowRight);
      dots += count;
    } else if (first >= 0 && y - last >= Math.max(3, 2 * stride)) finish();
    if (rows.length >= 33) break;
  }
  finish();
  return rows;
}

export interface OrtValue {
  data: Float32Array;
  dims: readonly number[];
}
export interface OrtSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>, fetches?: string[]): Promise<Record<string, OrtValue>>;
  release(): Promise<void>;
}
export interface Runtime {
  Tensor: new (kind: string, data: Float32Array | BigInt64Array, shape: number[]) => unknown;
  InferenceSession: { create(model: Uint8Array, options: object): Promise<OrtSession> };
  env: { wasm: { numThreads: number; wasmPaths: { mjs: string; wasm: string }; proxy: boolean } };
}

/** Only fixed, same-origin static assets can be loaded. Document pixels stay in memory throughout inference. */
export function handwritingAssetDirectory(assetBase: string, origin: URL): URL {
  const url = new URL(assetBase.endsWith('/') ? assetBase : assetBase + '/', origin);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.origin !== origin.origin ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Handwriting assets must use the application origin.');
  return new URL('handwriting/', url);
}

let current: { directory: string; loading: Promise<{ ort: Runtime; session: OrtSession }> } | undefined;

export async function verifiedAsset(url: URL, bytes: number, sha256: string) {
  const response = await fetch(url, { mode: 'same-origin', redirect: 'error', credentials: 'same-origin' });
  if (!response.ok) throw new Error('Handwriting model is unavailable.');
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== bytes) throw new Error('Handwriting model is incomplete.');
  const hash = globalThis.crypto?.subtle
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)), n=>n.toString(16).padStart(2,'0')).join('')
    : await (await import('../digest.ts')).digestHex(new Uint8Array(buffer));
  if (hash !== sha256) throw new Error('Handwriting model checksum mismatch.');
  return new Uint8Array(buffer);
}

export async function handwritingRuntime(directory: URL) {
  const asset = (file: string) => new URL(file, directory).href;
  const ort: Runtime = await import(/* @vite-ignore */ asset('ort.wasm.min.mjs'));
  ort.env.wasm.wasmPaths = {
    mjs: asset('ort-wasm-simd-threaded.mjs'),
    wasm: asset('ort-wasm-simd-threaded.wasm'),
  };
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  return ort;
}

async function loadModel(directory: URL) {
  const buffer = await verifiedAsset(
    new URL('en_PP-OCRv5_mobile_rec.onnx', directory),
    MODEL_BYTES,
    MODEL_HASH,
  );
  const ort = await handwritingRuntime(directory);
  const session = await ort.InferenceSession.create(buffer, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  });
  return { ort, session };
}

/** One session per extraction worker. Terminating the worker releases the WebAssembly heap. */
export async function recognizeLines(
  image: Raster,
  boxes: PixelBox[],
  assetBase: string,
  signal?: AbortSignal,
  adapter?: HandwritingAdapter,
) {
  if (adapter) validateHandwritingAdapter(adapter);
  const directory = handwritingAssetDirectory(assetBase, new URL(globalThis.location.href));
  if (current && current.directory !== directory.href)
    throw new Error('Create a fresh worker when changing the handwriting asset directory.');
  current ??= {
    directory: directory.href,
    loading: loadModel(directory).catch((error) => {
      current = undefined;
      throw error;
    }),
  };
  const { ort, session } = await current.loading;
  const reads = [];
  for (const box of boxes) {
    signal?.throwIfAborted();
    const line = prepareLine(image, box);
    if (!line) continue;
    const tensor = new ort.Tensor('float32', line.values, line.shape);
    const result = (await session.run({ [session.inputNames[0]]: tensor }))[session.outputNames[0]];
    signal?.throwIfAborted();
    const decoded = decodeLine(result.data, result.dims[2], adapter?.logBias);
    if (decoded.confidence >= 0.7 && /[\p{L}\p{N}]/u.test(decoded.text)) reads.push({ ...decoded, box });
  }
  return reads;
}
