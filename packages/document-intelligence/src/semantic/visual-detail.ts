/**
 * Distinguish a nearly uniform frame from visible image evidence before adding
 * any padding. Work in RGB so equally bright colors can still carry information.
 * The small spatial support threshold ignores isolated hot pixels and preserves
 * thin strokes. The caller supplies an opaque thumbnail, composited over white.
 */
export function hasVisualDetail(image: Pick<ImageData, 'width' | 'height' | 'data'>): boolean {
  const { data, width, height } = image;
  const size = width * height;
  if (size < 2) return false;
  const counts = new Uint32Array(256 * 3);
  for (let i = 0; i < data.length; i += 4) {
    counts[data[i]]++;
    counts[256 + data[i + 1]]++;
    counts[512 + data[i + 2]]++;
  }
  const median = [0, 0, 0];
  for (let channel = 0; channel < 3; channel++) {
    let seen = 0;
    for (let value = 0; value < 256; value++) {
      seen += counts[256 * channel + value];
      if (seen >= size / 2) { median[channel] = value; break; }
    }
  }
  const previousRow = new Uint8Array(width);
  const minAdjacent = Math.max(1, Math.min(16, Math.ceil(size / 20000)));
  let adjacent = 0;
  for (let y = 0, offset = 0; y < height; y++) {
    let left = false;
    for (let x = 0; x < width; x++, offset += 4) {
      const distinct = Math.abs(data[offset] - median[0]) >= 12 ||
        Math.abs(data[offset + 1] - median[1]) >= 12 || Math.abs(data[offset + 2] - median[2]) >= 12;
      if (distinct && (left || previousRow[x]) && ++adjacent >= minAdjacent) return true;
      previousRow[x] = Number(distinct);
      left = distinct;
    }
  }
  return false;
}
