/**
 * Reproducible Cueveris synthetic connector corpus and logistic-regression training.
 * Fit on vector-like ink, adapt to simulated scans, evaluate once on held-out drawing profiles.
 * Run with Node 24: node training/arrows.mjs [--write]
 */
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { endpointFeatures, endScore, enclosesInkLoop } from '../src/learned/arrow-features.ts';

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const profiles = {
  vector: { seed: 1901, widths: [40, 53, 66], heads: [5, 8], slopes: [0], thickness: [1, 2], grain: 0 },
  scan: {
    seed: 2407,
    widths: [35, 51, 77],
    heads: [4, 7, 10],
    slopes: [-0.14, 0, 0.14],
    thickness: [1, 2, 3],
    grain: 0.025,
  },
  heldout: {
    seed: 8101,
    widths: [42, 59, 83],
    heads: [6, 9, 11],
    slopes: [-0.1, 0.07],
    thickness: [1.5, 2.5],
    grain: 0.018,
  },
  calibration: {
    seed: 445,
    widths: [45, 63, 91],
    heads: [5, 9, 12],
    slopes: [-0.08, 0.05, 0.12],
    thickness: [1.4, 2.4],
    grain: 0.02,
  },
  finalAudit: {
    seed: 6623,
    widths: [39, 60, 88],
    heads: [4, 7, 11],
    slopes: [-0.06, 0.13],
    thickness: [1.7, 2.3],
    grain: 0.032,
  },
  audit: {
    seed: 7319,
    widths: [47, 68, 94],
    heads: [5, 8, 12],
    slopes: [-0.11, 0.09],
    thickness: [1.7, 2.7],
    grain: 0.033,
  },
};
const labels = ['right', 'left', 'both', 'shaft', 'tee-left', 'tee-right', 'diamond-right', 'dot-left'];

export function drawPatch(random, profile, label) {
  const choose = (values) => values[Math.floor(random() * values.length)];
  const width = choose(profile.widths),
    wing = choose(profile.heads);
  const length = Math.max(4, Math.round(wing * (1.15 + random() * 0.8)));
  const height = 4 * wing + 19,
    mid = Math.floor(height / 2);
  const thickness = choose(profile.thickness),
    slope = choose(profile.slopes);
  const open = random() > 0.5,
    fill = new Uint8Array(width * height);
  const isHead = (atRight) => label === 'both' || label === (atRight ? 'right' : 'left');
  for (let x = 0; x < width; x++) {
    const pen = mid + slope * (x - width / 2) * 0.65;
    for (let y = 0; y < height; y++) {
      const away = Math.abs(y - pen);
      let mark = away <= thickness / 2;
      for (const atRight of [false, true]) {
        const offset = atRight ? width - 1 - x : x;
        if (isHead(atRight) && offset <= length) {
          const edge = (wing * offset) / length;
          mark ||= open ? Math.abs(away - edge) <= Math.max(1, thickness * 0.65) : away <= edge;
        }
        if (label === (atRight ? 'tee-right' : 'tee-left') && offset < thickness * 1.7) mark ||= away <= wing;
        if (label === 'diamond-right' && atRight && offset <= 2 * wing)
          mark ||= Math.abs(away - wing + Math.abs(offset - wing)) <= thickness;
        if (label === 'dot-left' && !atRight) mark ||= (offset - wing) ** 2 + away ** 2 <= wing ** 2;
      }
      if (mark && (away < 1.1 || random() >= profile.grain)) fill[y * width + x] = 1;
    }
  }
  let top = height,
    bottom = 0;
  fill.forEach((v, i) => {
    if (v) {
      top = Math.min(top, Math.floor(i / width));
      bottom = Math.max(bottom, Math.floor(i / width));
    }
  });
  return { width, height: bottom - top + 1, ink: fill.slice(top * width, (bottom + 1) * width) };
}

function corpus(group, perClass) {
  const profile = profiles[group],
    rand = randomSource(profile.seed),
    result = [];
  for (let i = 0; i < perClass; i++)
    for (const label of labels) {
      const patch = drawPatch(rand, profile, label);
      result.push({ label, patch });
    }
  return result;
}

function fit(corpus, initial, epochs, rate) {
  const samples = corpus.flatMap(({ label, patch }) =>
    [false, true].map((right) => ({
      x: [1, ...endpointFeatures(patch, right)],
      y: +(label === 'both' || label === (right ? 'right' : 'left')),
    })),
  );
  const weights = initial ? [...initial] : Array(samples[0].x.length).fill(0);
  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradient = weights.map(() => 0);
    for (const { x, y } of samples) {
      const z = x.reduce((sum, v, j) => sum + v * weights[j], 0);
      const error = (1 / (1 + Math.exp(-z)) - y) * (y ? 2.6 : 1);
      x.forEach((v, j) => {
        gradient[j] += error * v;
      });
    }
    weights.forEach((v, j) => {
      weights[j] -= rate * (gradient[j] / samples.length + (j ? v * 0.0005 : 0));
    });
  }
  return weights;
}

function widestEnd(patch) {
  const a = endpointFeatures(patch, false),
    b = endpointFeatures(patch, true);
  const left = Math.max(a[3], a[6], a[9]),
    right = Math.max(b[3], b[6], b[9]);
  if (Math.abs(left - right) < 0.35) return 'none';
  return right > left ? 'right' : 'left';
}
function classify(patch, weights, rejectLoops = false, minimumScore = 0.85) {
  const left = endScore(patch, false, weights),
    right = endScore(patch, true, weights);
  if (
    Math.max(left, right) < minimumScore ||
    Math.min(left, right) > 0.22 ||
    (rejectLoops && enclosesInkLoop(patch))
  )
    return 'none';
  return right > left ? 'right' : 'left';
}
function evaluate(corpus, predict) {
  let accepted = 0,
    correct = 0,
    positive = 0,
    wrongDirection = 0,
    spurious = 0;
  for (const { patch, label } of corpus) {
    if (label === 'right' || label === 'left') positive++;
    const predicted = predict(patch);
    if (predicted === 'none') continue;
    accepted++;
    if (predicted === label) correct++;
    else if (label === 'right' || label === 'left') wrongDirection++;
    else spurious++;
  }
  return {
    examples: corpus.length,
    positive,
    accepted,
    correct,
    wrongDirection,
    spurious,
    precision: +(correct / (accepted || 1)).toFixed(4),
    recall: +(correct / positive).toFixed(4),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const original = corpus('vector', 80),
    adapted = corpus('scan', 120),
    test = corpus('heldout', 100);
  const clean = fit(original, null, 260, 1.5);
  const tuned = fit([...adapted, ...original.slice(0, 120)], clean, 480, 1.5).map((v) => +v.toFixed(6));
  const audit = corpus('audit', 120),
    calibration = corpus('calibration', 180),
    finalAudit = corpus('finalAudit', 130);
  // Among predeclared score thresholds, maximize recall at >=99.5% precision on calibration data.
  const grid = [0.65, 0.7, 0.75, 0.8, 0.85, 0.9].map((t) => ({
    threshold: t,
    ...evaluate(calibration, (p) => classify(p, tuned, true, t)),
  }));
  const selection = grid
    .filter((run) => run.precision >= 0.995)
    .sort((a, b) => b.recall - a.recall || b.precision - a.precision)[0];
  if (!selection) throw new Error('No connector threshold reached the requested calibration precision.');
  const threshold = selection.threshold;
  const report = {
    data: {
      vector: original.length,
      scans: adapted.length,
      calibration: calibration.length,
      heldout: test.length,
      audit: audit.length,
      finalAudit: finalAudit.length,
    },
    widestEnd: evaluate(test, widestEnd),
    clean: evaluate(test, (p) => classify(p, clean)),
    adapted: evaluate(test, (p) => classify(p, tuned)),
    enclosedSymbolCheck: evaluate(test, (p) => classify(p, tuned, true)),
    calibration: selection,
    shipped: evaluate(test, (p) => classify(p, tuned, true, threshold)),
    additionalAudit: evaluate(audit, (p) => classify(p, tuned, true, threshold)),
    finalAudit: evaluate(finalAudit, (p) => classify(p, tuned, true, threshold)),
  };
  if (process.argv.includes('--write')) {
    await writeFile(
      new URL('../src/learned/arrow-weights.ts', import.meta.url),
      '// Generated by training/arrows.mjs --write. Bias followed by 24 endpoint features.\nexport const ARROW_WEIGHTS = ' +
        JSON.stringify(tuned) +
        ';\nexport const MIN_ARROW_SCORE = ' +
        threshold +
        ';\n',
    );
    await writeFile(
      new URL('arrow-evaluation.json', import.meta.url),
      JSON.stringify(report, null, 2) + '\n',
    );
  }
  console.log(JSON.stringify(report, null, 2));
}
