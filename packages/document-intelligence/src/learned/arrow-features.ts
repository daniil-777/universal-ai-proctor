/** Binary connector, rotated so its long axis runs along x. Each nonzero byte marks a foreground pixel. */
export interface InkPatch {
  width: number;
  height: number;
  ink: Uint8Array;
}

/**
 * Measure the silhouette at fixed distances from an endpoint in units of connector height.
 * These features retain sloping wings even for hollow arrowheads. Uniform resizing has little effect.
 */
export function endpointFeatures(patch: InkPatch, right: boolean): number[] {
  const { width, height, ink } = patch;
  const features: number[] = [];
  const middle = (height - 1) / 2;
  const toX = (offset: number) => (right ? width - 1 - offset : offset);
  for (const multiple of [0, 0.15, 0.3, 0.5, 0.7, 0.9, 1.2, 1.5]) {
    const center = Math.min(Math.floor(width / 2), Math.round(height * multiple));
    const radius = Math.max(1, Math.round(height * 0.08));
    let minimum = height,
      maximum = -1,
      dots = 0,
      sampled = 0;
    for (
      let offset = Math.max(0, center - radius);
      offset <= Math.min(width - 1, center + radius);
      offset++
    ) {
      const x = toX(offset);
      for (let y = 0; y < height; y++) {
        if (!ink[y * width + x]) continue;
        minimum = Math.min(minimum, y);
        maximum = Math.max(maximum, y);
        dots++;
      }
      sampled++;
    }
    const spread = maximum >= minimum ? (maximum - minimum + 1) / height : 0;
    const balance =
      maximum >= minimum ? 1 - Math.min(1, Math.abs((maximum + minimum) / 2 - middle) / (height / 2)) : 0;
    features.push(spread, dots / (sampled * height), balance * spread);
  }
  return features;
}

export function endScore(patch: InkPatch, right: boolean, weights: readonly number[]): number {
  const features = endpointFeatures(patch, right);
  let score = weights[0];
  for (let i = 0; i < features.length; i++) score += weights[i + 1] * features[i];
  return 1 / (1 + Math.exp(-score));
}

/**
 * Hollow diamonds can have the same endpoint silhouette as a chevron. Reject closed symbols
 * by checking for enclosed background after a one-pixel dilation to bridge scan dropouts.
 */
export function enclosesInkLoop({ ink, width, height }: InkPatch): boolean {
  const blocked = ink.slice(),
    queue = new Int32Array(ink.length);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (ink[i - 1] || ink[i + 1] || ink[i - width] || ink[i + width]) blocked[i] = 1;
    }
  for (let seed = 0; seed < blocked.length; seed++) {
    if (blocked[seed]) continue;
    let length = 1,
      boundary = false;
    queue[0] = seed;
    blocked[seed] = 1;
    for (let n = 0; n < length; n++) {
      const i = queue[n],
        x = i % width,
        y = Math.floor(i / width);
      boundary ||= x === 0 || x === width - 1 || y === 0 || y === height - 1;
      // Four-connected background is the complement of eight-connected foreground.
      for (const next of [
        x ? i - 1 : -1,
        x + 1 < width ? i + 1 : -1,
        y ? i - width : -1,
        y + 1 < height ? i + width : -1,
      ]) {
        if (next >= 0 && !blocked[next]) {
          blocked[next] = 1;
          queue[length++] = next;
        }
      }
    }
    if (!boundary && length >= Math.max(3, height * 0.22)) return true;
  }
  return false;
}
