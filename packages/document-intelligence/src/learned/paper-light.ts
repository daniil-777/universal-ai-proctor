import type { Raster } from './pixels.ts';

/** Correct slowly varying illumination from paper and desk shadows with a local
 * upper luminance percentile. Interpolating adjacent tiles avoids seams. All
 * computations leave the image dimensions and source coordinates unchanged. */
export function levelPaper(image: Raster): Raster {
  const { width, height, data } = image;
  const cell = Math.max(28, Math.round(Math.min(width, height) / 22));
  const cols = Math.ceil(width / cell),
    rows = Math.ceil(height / cell);
  const hist = new Uint32Array(rows * cols * 64);
  const tone = (at: number) => (77 * data[at] + 150 * data[at + 1] + 29 * data[at + 2]) >>> 8;
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const k = Math.floor(y / cell) * cols + Math.floor(x / cell);
      hist[64 * k + (tone(4 * (y * width + x)) >> 2)]++;
    }
  const paper = new Float32Array(rows * cols);
  for (let k = 0; k < paper.length; k++) {
    const start = 64 * k;
    let n = 0;
    for (let j = 0; j < 64; j++) n += hist[start + j];
    let count = 0,
      j = 63;
    while (j > 0 && count + hist[start + j] < n * 0.15) count += hist[start + j--];
    paper[k] = j * 4 + 3;
  }
  const result = new Uint8ClampedArray(data.length);
  const left = new Int32Array(width),
    right = new Int32Array(width),
    frac = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const u = Math.max(0, Math.min(cols - 1, (x + 0.5) / cell - 0.5));
    left[x] = Math.floor(u);
    right[x] = Math.min(cols - 1, left[x] + 1);
    frac[x] = u - left[x];
  }
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, Math.min(rows - 1, (y + 0.5) / cell - 0.5));
    const top = Math.floor(v),
      bottom = Math.min(rows - 1, top + 1),
      dy = v - top;
    for (let x = 0; x < width; x++) {
      const dx = frac[x],
        a = top * cols,
        b = bottom * cols;
      const back =
        (1 - dy) * ((1 - dx) * paper[a + left[x]] + dx * paper[a + right[x]]) +
        dy * ((1 - dx) * paper[b + left[x]] + dx * paper[b + right[x]]);
      const i = 4 * (y * width + x);
      const gray = 255 - Math.max(0, back - tone(i) - 2) * Math.min(3.5, 470 / Math.max(1, back));
      result[i] = result[i + 1] = result[i + 2] = gray;
      result[i + 3] = 255;
    }
  }
  return { width, height, data: result };
}
