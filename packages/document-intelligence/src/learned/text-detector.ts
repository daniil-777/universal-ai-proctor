import { clampBox, resampleLine, type PixelBox, type Raster } from './pixels.ts';
import { handwritingRuntime, verifiedAsset, type OrtSession, type Runtime } from './handwriting.ts';

const MODEL = 'PP-OCRv5_mobile_det.onnx';
const BYTES = 4826518;
const SHA256 = 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d';
const SIDE = 960;
export interface TextRegion {
  box: PixelBox;
  cx: number;
  cy: number;
  width: number;
  height: number;
  angle: number;
  score: number;
}

/** Follow the publisher's 960-side BGR pipeline, rounding dimensions to its
 * network stride. The detector and source use different pixel coordinate spaces. */
export function detectorInput(image: Raster) {
  const scale = SIDE / Math.max(image.width, image.height);
  const dim = (n: number) => Math.max(32, Math.round((n * scale) / 32) * 32);
  const width = dim(image.width),
    height = dim(image.height);
  const data = resampleLine(
    image,
    { x: 0, y: 0, width: image.width, height: image.height },
    width,
    height,
    width,
    true,
  );
  const plane = width * height,
    mean = [0.485, 0.456, 0.406],
    std = [0.229, 0.224, 0.225];
  for (let k = 0; k < 3; k++)
    for (let i = k * plane; i < (k + 1) * plane; i++) data[i] = ((data[i] + 1) * 0.5 - mean[k]) / std[k];
  return { data, width, height };
}

/** Find connected text kernels in the DB probability map. Principal axes give a
 * text-aligned rectangle. Expand by area/perimeter to restore the ink margin
 * removed during detector training, then transform the corners to source pixels. */
export function probabilityRegions(
  map: Float32Array,
  width: number,
  height: number,
  image: Pick<Raster, 'width' | 'height'>,
) {
  if (width <= 0 || height <= 0 || width * height !== map.length || map.length > SIDE * SIDE)
    throw Error('Invalid text detection map.');
  const sx = image.width / width,
    sy = image.height / height;
  const mask = new Uint8Array(map.length);
  for (let i = 0; i < map.length; i++) if (map[i] >= 0.3) mask[i] = 1;
  const queue = new Int32Array(map.length),
    regions: TextRegion[] = [];
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed]) continue;
    mask[seed] = 0;
    queue[0] = seed;
    let count = 1,
      sumX = 0,
      sumY = 0,
      sumXX = 0,
      sumYY = 0,
      sumXY = 0,
      sumProb = 0;
    for (let j = 0; j < count; j++) {
      const at = queue[j],
        x = at % width,
        y = Math.floor(at / width);
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumYY += y * y;
      sumXY += x * y;
      sumProb += map[at];
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
          const n = yy * width + xx;
          if (mask[n]) {
            mask[n] = 0;
            queue[count++] = n;
          }
        }
      }
    }
    if (count < 8 || sumProb / count < 0.6) continue;
    const mx = sumX / count,
      my = sumY / count;
    const theta =
      0.5 *
      Math.atan2(2 * (sumXY / count - mx * my), sumXX / count - mx * mx - (sumYY / count - my * my));
    const cos = Math.cos(theta),
      sin = Math.sin(theta);
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (let j = 0; j < count; j++) {
      const x = (queue[j] % width) - mx,
        y = Math.floor(queue[j] / width) - my;
      const u = x * cos + y * sin,
        v = -x * sin + y * cos;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const long = u1 - u0 + 1,
      short = v1 - v0 + 1;
    if (short < 2 || count / (long * short) < 0.2) continue;
    const pad = (1.5 * short * long) / (2 * (short + long));
    const cx = (mx + ((u0 + u1) * cos - (v0 + v1) * sin) / 2 + 0.5) * sx;
    const cy = (my + ((u0 + u1) * sin + (v0 + v1) * cos) / 2 + 0.5) * sy;
    const rw = (long + 2 * pad) * Math.hypot(cos * sx, sin * sy);
    const rh = (short + 2 * pad) * Math.hypot(sin * sx, cos * sy);
    const angle = Math.atan2(sin * sy, cos * sx);
    const spanX = Math.abs(Math.cos(angle)) * rw + Math.abs(Math.sin(angle)) * rh;
    const spanY = Math.abs(Math.sin(angle)) * rw + Math.abs(Math.cos(angle)) * rh;
    const box = clampBox({ x: cx - spanX / 2, y: cy - spanY / 2, width: spanX, height: spanY }, image);
    if (box && rw >= 4 && rh >= 3 && rw / rh <= 40)
      regions.push({ box, cx, cy, width: rw, height: rh, angle, score: sumProb / count });
  }
  return regions.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

/** Sample an oriented strip into a small white-backed patch. The original page
 * bounds stay on the region and are used for every exported citation. */
export function rectifyRegion(image: Raster, region: TextRegion): Raster {
  const scale = Math.min(1, 80 / region.height, 2000 / region.width);
  const width = Math.max(1, Math.round(region.width * scale)),
    height = Math.max(1, Math.round(region.height * scale));
  const data = new Uint8ClampedArray(width * height * 4),
    cos = Math.cos(region.angle),
    sin = Math.sin(region.angle);
  const sample = (xx: number, yy: number, k: number) => {
    const i = 4 * (yy * image.width + xx);
    return 255 - ((255 - image.data[i + k]) * image.data[i + 3]) / 255;
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = ((x + 0.5) / width - 0.5) * region.width,
        v = ((y + 0.5) / height - 0.5) * region.height;
      const fx = region.cx + u * cos - v * sin - 0.5,
        fy = region.cy + u * sin + v * cos - 0.5,
        at = (y * width + x) * 4;
      data[at + 3] = 255;
      if (fx < 0 || fx > image.width - 1 || fy < 0 || fy > image.height - 1) {
        data[at] = data[at + 1] = data[at + 2] = 255;
        continue;
      }
      const x0 = Math.floor(fx),
        y0 = Math.floor(fy),
        x1 = Math.min(x0 + 1, image.width - 1),
        y1 = Math.min(y0 + 1, image.height - 1);
      const dx = fx - x0,
        dy = fy - y0;
      for (let k = 0; k < 3; k++) {
        data[at + k] =
          (1 - dy) * ((1 - dx) * sample(x0, y0, k) + dx * sample(x1, y0, k)) +
          dy * ((1 - dx) * sample(x0, y1, k) + dx * sample(x1, y1, k));
      }
    }
  return { width, height, data };
}

let loaded: { url: string; promise: Promise<{ ort: Runtime; session: OrtSession }> } | undefined;
export async function detectTextRegions(image: Raster, directory: URL, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (loaded && loaded.url !== directory.href)
    throw Error('Use a new worker for a different text detector.');
  loaded ??= {
    url: directory.href,
    promise: (async () => {
      const bytes = await verifiedAsset(new URL(MODEL, directory), BYTES, SHA256);
      const ort = await handwritingRuntime(directory);
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
        logSeverityLevel: 3,
      });
      return { ort, session };
    })().catch((error) => {
      loaded = undefined;
      throw error;
    }),
  };
  const { ort, session } = await loaded.promise;
  signal?.throwIfAborted();
  const input = detectorInput(image);
  const tensor = new ort.Tensor('float32', input.data, [1, 3, input.height, input.width]);
  const result = (await session.run({ [session.inputNames[0]]: tensor }))[session.outputNames[0]];
  signal?.throwIfAborted();
  const [height, width] = result.dims.slice(-2);
  return probabilityRegions(result.data, width, height, image);
}
