/** A local prototype descriptor. It records coarse appearance, without retaining the source raster. */
const side = 48;
const regions = 10; // whole image plus a 3 × 3 spatial grid
const widths = [12, 6, 9, 10]; // hue/neutral color, lightness, orientation/flat, local binary pattern
const fieldWeights = [.28, .15, .42, .15];
const bins = widths.reduce((a, b) => a + b, 0);
const dimensions = bins * regions;
const neighbors = [-side - 1, -side, -side + 1, 1, side + 1, side, side - 1, -1];

function sample(rgba: Uint8ClampedArray, width: number, x: number, y: number, rgb: number[]) {
  const i = (y * width + x) * 4;
  const alpha = rgba[i + 3] / 255;
  for (let c = 0; c < 3; c++) rgb[c] += (alpha * rgba[i + c] + (1 - alpha) * 255) / 4;
}
function hueBin(r: number, g: number, b: number, light: number) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
  if (chroma < 15 || chroma / Math.max(1, max) < .17) return 8 + Math.min(3, Math.floor(light / 64));
  const hue = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
  return Math.floor(((hue + 6) % 6) * 8 / 6);
}

/** Describe an RGBA raster in bounded work. Low-detail or malformed images have no valid reference. */
export function describeReferencePixels(rgba: Uint8ClampedArray, width: number, height: number): number[] | null {
  if (!(rgba instanceof Uint8ClampedArray) || !Number.isInteger(width) || !Number.isInteger(height) ||
      width < 12 || height < 12 || width * height * 4 !== rgba.length) return null;
  const luminance = new Float32Array(side * side), color = new Uint8Array(side * side);
  let sum = 0, sumSquares = 0;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const rgb = [0, 0, 0];
    for (const dy of [.25, .75]) for (const dx of [.25, .75]) {
      sample(rgba, width, Math.floor((x + dx) * width / side), Math.floor((y + dy) * height / side), rgb);
    }
    const i = y * side + x, value = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
    luminance[i] = value;
    color[i] = hueBin(rgb[0], rgb[1], rgb[2], value);
    sum += value;
    sumSquares += value * value;
  }
  const variance = sumSquares / luminance.length - (sum / luminance.length) ** 2;
  if (variance < 36) return null;

  const counts = new Float64Array(dimensions);
  let edgePixels = 0;
  for (let y = 1; y < side - 1; y++) for (let x = 1; x < side - 1; x++) {
    const i = y * side + x, value = luminance[i];
    const gx = luminance[i + 1] - luminance[i - 1], gy = luminance[i + side] - luminance[i - side];
    const magnitude = Math.hypot(gx, gy);
    if (magnitude >= 12) edgePixels++;
    const edge = Math.min(1, magnitude / 42);
    const angle = ((Math.atan2(gy, gx) + Math.PI) % Math.PI) * 8 / Math.PI;
    const direction = Math.floor(angle) % 8, fraction = angle - Math.floor(angle);
    let bits = 0, turns = 0;
    for (const [n, offset] of neighbors.entries()) if (luminance[i + offset] > value + 3) bits |= 1 << n;
    let population = 0;
    for (let n = 0; n < 8; n++) {
      const bit = (bits >> n) & 1;
      population += bit;
      if (bit !== ((bits >> ((n + 1) % 8)) & 1)) turns++;
    }
    const texture = turns <= 2 ? population : 9;
    for (const region of [0, 1 + Math.floor(y * 3 / side) * 3 + Math.floor(x * 3 / side)]) {
      const offset = region * bins;
      counts[offset + color[i]]++;
      counts[offset + 12 + Math.min(5, Math.floor(value * 6 / 256))]++;
      counts[offset + 18 + direction] += edge * (1 - fraction);
      counts[offset + 18 + (direction + 1) % 8] += edge * fraction;
      counts[offset + 26] += 1 - edge;
      counts[offset + 27 + texture]++;
    }
  }
  if (edgePixels < 20) return null;
  // Each cell/field is a distribution. Square-rooting its bins embeds the
  // weighted Hellinger distance as an ordinary Euclidean distance.
  const result = new Array<number>(dimensions);
  for (let region = 0; region < regions; region++) {
    const spatialWeight = region === 0 ? .24 : .76 / 9;
    let start = region * bins;
    for (const [field, size] of widths.entries()) {
      let total = 0;
      for (let j = start; j < start + size; j++) total += counts[j];
      for (let j = start; j < start + size; j++) result[j] = Math.sqrt(spatialWeight * fieldWeights[field] * counts[j] / total);
      start += size;
    }
  }
  return result;
}
export interface ReferenceSample {stageId: string; features: number[]}
export interface ReferenceMatch {stageId: string; similarity: number; runnerUp: number}
function valid(features: number[]) {
  if (!Array.isArray(features) || features.length !== dimensions) return false;
  let square = 0;
  for (const v of features) {
    if (!Number.isFinite(v) || v < 0 || v > 1) return false;
    square += v * v;
  }
  return Math.abs(square - 1) < .002;
}
function similarity(left: number[], right: number[]) {
  let distance = 0;
  for (let i = 0; i < dimensions; i++) distance += (left[i] - right[i]) ** 2;
  return Math.max(0, 1 - Math.sqrt(distance / 2));
}
/** Match only explicit operator-labeled views. Multiple copies of one view provide no extra votes. */
export function matchReference(samples: ReferenceSample[], features: number[]): ReferenceMatch | null {
  if (!valid(features) || !Array.isArray(samples)) return null;
  const perStage = new Map<string, {similarity: number; sample: ReferenceSample}>();
  const accepted = samples.filter(s => s && typeof s.stageId === 'string' && s.stageId.trim() && valid(s.features));
  for (const sample of accepted) {
    const score = similarity(features, sample.features);
    const prior = perStage.get(sample.stageId);
    if (!prior || score > prior.similarity) perStage.set(sample.stageId, {similarity: score, sample});
  }
  const [best, rival] = [...perStage.values()].sort((a, b) => b.similarity - a.similarity);
  if (!best) return null;
  // With no negative prototype, only recognize a near-reproduction of the
  // registered scene. This operating point cannot calibrate arbitrary views.
  if (!rival) return best.similarity >= .965 ? {stageId: best.sample.stageId, similarity: best.similarity, runnerUp: 0} : null;
  const distance = 1 - best.similarity;
  if (best.similarity < .78 || best.similarity - rival.similarity < .045 || distance > .72 * (1 - rival.similarity)) return null;
  // Calibrate locally against the winning prototype's closest different-stage
  // prototype. Similar-looking stages necessarily have smaller acceptance radii.
  let nearestOther = 0;
  for (const sample of accepted) if (sample.stageId !== best.sample.stageId)
    nearestOther = Math.max(nearestOther, similarity(best.sample.features, sample.features));
  if (distance > .74 * (1 - nearestOther) + .005) return null;
  return {stageId: best.sample.stageId, similarity: best.similarity, runnerUp: rival.similarity};
}
