/** Geometry in source-image pixels. OCR engines and the diagram reader share this coordinate system. */
export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}
export interface LocatedLine {
  recognizer?: 'tesseract' | 'pp-ocrv5' | 'trocr';
  text: string;
  box: PixelBox;
  confidence: number;
}

export function validRaster(image: Raster): boolean {
  return (
    Number.isSafeInteger(image.width) &&
    Number.isSafeInteger(image.height) &&
    image.width > 0 &&
    image.height > 0 &&
    image.data.length === 4 * image.width * image.height
  );
}

/** Composite alpha over paper so transparent PNG pixels do not turn into strokes. */
export function luma(image: Raster, x: number, y: number): number {
  const offset = 4 * (y * image.width + x);
  const rgba = image.data;
  const gray = (77 * rgba[offset] + 150 * rgba[offset + 1] + 29 * rgba[offset + 2]) / 256;
  return 255 - ((255 - gray) * rgba[offset + 3]) / 255;
}

/** Otsu's two-class threshold on a bounded grid. Clamp extremes for very sparse ink and photographs. */
export function inkThreshold(image: Raster): number {
  const counts = new Uint32Array(256);
  const stride = Math.max(1, Math.ceil(Math.sqrt((image.width * image.height) / 65_536)));
  let count = 0;
  let total = 0;
  for (let y = 0; y < image.height; y += stride) {
    for (let x = 0; x < image.width; x += stride) {
      const value = Math.round(luma(image, x, y));
      counts[value]++;
      total += value;
      count++;
    }
  }
  let leftCount = 0;
  let leftSum = 0;
  let maximum = 0;
  let threshold = 145;
  for (let value = 0; value < counts.length - 1; value++) {
    leftCount += counts[value];
    leftSum += value * counts[value];
    const rightCount = count - leftCount;
    if (!leftCount || !rightCount) continue;
    const difference = leftSum / leftCount - (total - leftSum) / rightCount;
    const variance = leftCount * rightCount * difference * difference;
    if (variance > maximum) {
      maximum = variance;
      threshold = value;
    }
  }
  return Math.max(80, Math.min(210, threshold + 8));
}

export function clampBox(box: PixelBox, image: Pick<Raster, 'width' | 'height'>, pad = 0): PixelBox | undefined {
  if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0)
    return;
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  const right = Math.min(image.width, Math.ceil(box.x + box.width + pad));
  const bottom = Math.min(image.height, Math.ceil(box.y + box.height + pad));
  if (right > x && bottom > y) return { x, y, width: right - x, height: bottom - y };
}

function whiteBackedChannel(rgba: Uint8Array | Uint8ClampedArray, offset: number, channel: number) {
  return 255 - ((255 - rgba[offset + channel]) * rgba[offset + 3]) / 255;
}

/**
 * Bilinearly sample a clipped line into CHW float32 in [-1, 1]. Precompute horizontal
 * coordinates and write straight into the network input without an intermediate canvas.
 */
export function resampleLine(
  image: Raster,
  box: PixelBox,
  width: number,
  height: number,
  stride: number,
  bgr: boolean,
) {
  const plane = height * stride;
  const values = new Float32Array(3 * plane);
  const xs = new Int32Array(width),
    fraction = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const sourceX = Math.max(0, Math.min(box.width - 1, ((x + 0.5) * box.width) / width - 0.5));
    xs[x] = box.x + Math.floor(sourceX);
    fraction[x] = sourceX % 1;
  }
  const rightEdge = box.x + box.width - 1;
  for (let y = 0; y < height; y++) {
    const sourceY = Math.max(0, Math.min(box.height - 1, ((y + 0.5) * box.height) / height - 0.5));
    const top = box.y + Math.floor(sourceY);
    const bottom = Math.min(box.y + box.height - 1, top + 1);
    const dy = sourceY % 1;
    for (let x = 0; x < width; x++) {
      const left = xs[x],
        right = Math.min(rightEdge, left + 1),
        dx = fraction[x];
      const a = 4 * (top * image.width + left),
        b = 4 * (top * image.width + right);
      const c = 4 * (bottom * image.width + left),
        d = 4 * (bottom * image.width + right);
      for (let k = 0; k < 3; k++) {
        const channel = bgr ? 2 - k : k;
        const upper =
          whiteBackedChannel(image.data, a, channel) * (1 - dx) +
          whiteBackedChannel(image.data, b, channel) * dx;
        const lower =
          whiteBackedChannel(image.data, c, channel) * (1 - dx) +
          whiteBackedChannel(image.data, d, channel) * dx;
        values[k * plane + y * stride + x] = (upper * (1 - dy) + lower * dy) / 127.5 - 1;
      }
    }
  }
  return values;
}
