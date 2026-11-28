import type { IFD } from 'utif2';
import { boundedSize, checkSignal, READER_LIMITS } from './types.ts';
import { context, release, surface, type Surface } from './visual.ts';

// Only baseline imaging tags enter the pixel decoder. EXIF, MakerNotes and previews
// have their own directory trees and are unnecessary for reading a document scan.
const tags = new Set([
  254, 256, 257, 258, 259, 262, 266, 273, 274, 277, 278, 279, 284, 292, 293, 317, 320, 322, 323, 324, 325,
  338, 339, 347, 513, 514, 515, 519, 520, 521, 530,
]);
type NumericIFD = Record<string, number[] | Uint8Array>;

function directories(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    little = bytes[0] === 73;
  const u16 = (n: number) => view.getUint16(n, little),
    u32 = (n: number) => view.getUint32(n, little);
  if (bytes.length < 8 || u16(2) !== 42)
    throw new Error('Export the scan in classic TIFF, PNG, or PDF format.');
  const out: NumericIFD[] = [],
    visited = new Set<number>();
  for (let offset = u32(4); offset;) {
    if (offset + 2 > bytes.length || visited.has(offset) || visited.size >= 1024)
      throw new Error('Invalid TIFF page directory.');
    visited.add(offset);
    const count = u16(offset),
      next = offset + 2 + count * 12;
    if (count > 2048 || next + 4 > bytes.length)
      throw new Error('The TIFF page metadata is too large or incomplete.');
    const fields: NumericIFD = {};
    for (let i = 0; i < count; i++) {
      const p = offset + 2 + i * 12,
        tag = u16(p),
        type = u16(p + 2),
        n = u32(p + 4);
      if (!tags.has(tag)) continue;
      const size = [1, 7].includes(type) ? 1 : type === 3 ? 2 : type === 4 ? 4 : 0;
      const start = n * size <= 4 ? p + 8 : u32(p + 8);
      if (!size || n > 262_144 || start + n * size > bytes.length)
        throw new Error('A TIFF imaging tag exceeds the local reader limits.');
      fields['t' + tag] =
        size === 1
          ? bytes.subarray(start, start + n)
          : Array.from({ length: n }, (_, j) => (size === 2 ? u16(start + j * 2) : u32(start + j * 4)));
    }
    if (fields.t256 && fields.t257 && !((fields.t254?.[0] || 0) & 1)) out.push(fields);
    offset = u32(next);
  }
  return out;
}
function checkPage(fields: NumericIFD, length: number) {
  const [w, h] = [fields.t256[0], fields.t257[0]],
    samples = fields.t277?.[0] || 1;
  if (
    !w ||
    !h ||
    w * h > 16_000_000 ||
    (fields.t258?.length || 0) > 4 ||
    fields.t258?.some((bits) => bits > 16 || !bits) ||
    samples > 4 ||
    [w, h].some((n) => n > 32768)
  )
    throw new Error('Resize each TIFF page below 16 megapixels and use up to four 16-bit channels.');
  const compression = fields.t259?.[0] || 1;
  if (![1, 2, 3, 4, 5, 6, 7, 8, 32773, 32946].includes(compression) || fields.t284?.[0] === 2)
    throw new Error('Re-export this TIFF with standard chunky scan compression.');
  if (fields.t322 && (!fields.t322[0] || !fields.t323?.[0] || fields.t322[0] * fields.t323[0] > 16_000_000))
    throw new Error('The TIFF tile dimensions exceed the local reader limit.');
  const starts = fields.t324 || fields.t273,
    sizes = fields.t325 || fields.t279;
  if (
    !starts?.length ||
    !sizes ||
    starts.length !== sizes.length ||
    starts.some((s, i) => s + sizes[i] > length)
  )
    throw new Error('The TIFF pixel strips are incomplete.');
}

export async function readTiff(
  bytes: Uint8Array,
  onPage: (canvas: Surface, page: number, total: number) => Promise<void>,
  signal?: AbortSignal,
  onlyPage?: number,
) {
  const pages = directories(bytes),
    { default: tiff } = await import('utif2');
  if (!pages.length) throw new Error('This TIFF contains no decodable pages.');
  const data =
    bytes.buffer instanceof ArrayBuffer && !bytes.byteOffset && bytes.length === bytes.buffer.byteLength
      ? bytes.buffer
      : Uint8Array.from(bytes).buffer;
  for (const [i, fields] of pages.slice(0, READER_LIMITS.pages).entries()) {
    checkSignal(signal);
    if (onlyPage !== undefined && i + 1 !== onlyPage) continue;
    checkPage(fields, data.byteLength);
    const part = fields as unknown as IFD;
    tiff.decodeImage(data, part);
    const rgba = tiff.toRGBA8(part),
      w = part.width,
      h = part.height,
      orientation = fields.t274?.[0] || 1,
      swap = orientation >= 5 && orientation <= 8;
    const flipX = [2, 3, 7, 8].includes(orientation),
      flipY = [3, 4, 6, 7].includes(orientation);
    const size = boundedSize(swap ? h : w, swap ? w : h),
      canvas = surface(size.width, size.height),
      ctx = context(canvas);
    try {
      const image = ctx.createImageData(size.width, size.height);
      for (let y = 0; y < size.height; y++)
        for (let x = 0; x < size.width; x++) {
          const u = (x + 0.5) / size.width,
            v = (y + 0.5) / size.height;
          const dx = swap ? v : u,
            dy = swap ? u : v;
          const sx = Math.floor((flipX ? 1 - dx : dx) * w);
          const sy = Math.floor((flipY ? 1 - dy : dy) * h);
          const src = (sy * w + sx) * 4,
            dst = (y * size.width + x) * 4,
            alpha = rgba[src + 3] / 255;
          for (let k = 0; k < 3; k++) image.data[dst + k] = rgba[src + k] * alpha + 255 * (1 - alpha);
          image.data[dst + 3] = 255;
        }
      ctx.putImageData(image, 0, 0);
      await onPage(canvas, i + 1, pages.length);
    } finally {
      release(canvas);
      part.data = new Uint8Array(0);
    }
  }
}
