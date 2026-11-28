import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import * as ort from 'onnxruntime-web/wasm';
import { ALPHABET } from '../../src/learned/alphabet.ts';
import { detectDiagramConnections } from '../../src/learned/diagram.ts';
import {
  decodeLine,
  handwritingAssetDirectory,
  prepareLine,
  segmentLines,
  validateHandwritingAdapter,
} from '../../src/learned/handwriting.ts';
import { readVisualDetails } from '../../src/learned/index.ts';
import { inkThreshold } from '../../src/learned/pixels.ts';
import { ctcBiasGradient, editDistance } from '../../training/ctc.mjs';

function arrowImage(style, vertical = false) {
  const c = createCanvas(vertical ? 80 : 240, vertical ? 240 : 80),
    g = c.getContext('2d');
  g.fillStyle = 'white';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = 'black';
  g.lineWidth = 2;
  g.save();
  if (vertical) {
    g.translate(c.width, 0);
    g.rotate(Math.PI / 2);
  }
  g.beginPath();
  g.moveTo(79, 40);
  g.lineTo(161, 40);
  g.stroke();
  const head = (x, d) => {
    g.beginPath();
    g.moveTo(x - d * 13, 32);
    g.lineTo(x, 40);
    g.lineTo(x - d * 13, 48);
    g.stroke();
  };
  if (style === 'right' || style === 'both') head(161, 1);
  if (style === 'left' || style === 'both') head(79, -1);
  g.restore();
  const makeLine = (at, text) => ({
    text,
    confidence: 0.93,
    box: vertical ? { x: 16, y: at, width: 48, height: 26 } : { x: at, y: 28, width: 56, height: 24 },
  });
  return {
    image: g.getImageData(0, 0, c.width, c.height),
    lines: [makeLine(vertical ? 43 : 15, 'Fold the carton'), makeLine(173, 'Seal the carton')],
  };
}
test('ink features recover actual direction and source bounds, including upward flow', () => {
  for (const vertical of [false, true])
    for (const [style, pair] of [
      ['right', [0, 1]],
      ['left', [1, 0]],
    ]) {
      const { image, lines } = arrowImage(style, vertical);
      const matches = detectDiagramConnections(image, lines);
      assert.deepEqual(
        matches.map((e) => [e.from, e.to]),
        [pair],
      );
      assert.ok(matches[0].box.width > 0 && matches[0].box.height > 0);
    }
});
test('no inferred direction for unheaded or bidirectional connectors and occluded labels', () => {
  for (const kind of ['none', 'both']) {
    const { image, lines } = arrowImage(kind);
    assert.deepEqual(detectDiagramConnections(image, lines, inkThreshold(image)), []);
  }
  const { image, lines } = arrowImage('right');
  lines.push({ ...lines[1], text: 'Other endpoint' });
  assert.deepEqual(detectDiagramConnections(image, lines, inkThreshold(image)), []);
});
test('rejects external model/runtime paths and malformed fine-tuned bias vectors', () => {
  const origin = new URL('https://example.test/cue/worker.js');
  assert.equal(
    handwritingAssetDirectory('/cue/models/', origin).href,
    'https://example.test/cue/models/handwriting/',
  );
  assert.throws(() => handwritingAssetDirectory('https://other.example/models', origin));
  assert.throws(() => handwritingAssetDirectory('data:text/javascript,void 0', origin));
  assert.throws(() =>
    validateHandwritingAdapter({ version: 1, model: 'en_PP-OCRv5_mobile_rec', logBias: [1] }),
  );
});
test('CTC preserves repeated letters separated by blanks and selects the correct alphabet', () => {
  const k = ALPHABET.length,
    a = ALPHABET.indexOf('A'),
    s = ALPHABET.indexOf(' ');
  const peaks = [a, a, 0, a, 0, s, 0, a],
    probabilities = new Float32Array(peaks.length * k);
  peaks.forEach((p, i) => {
    probabilities[i * k + p] = 1;
  });
  assert.deepEqual(decodeLine(probabilities, k), { text: 'AA A', confidence: 1 });
  assert.throws(() => decodeLine(probabilities, k - 1));
});
test('CTC output-bias gradients match finite differences for adjacent repeated labels', () => {
  const p = [0.2, 0.6, 0.2, 0.7, 0.2, 0.1, 0.1, 0.7, 0.2, 0.4, 0.3, 0.3],
    label = [1, 1],
    bias = [-0.08, 0.05, 0.02];
  const analytical = ctcBiasGradient(p, label, bias);
  bias.forEach((_, i) => {
    const up = [...bias],
      down = [...bias];
    up[i] += 0.0001;
    down[i] -= 0.0001;
    const finite = (ctcBiasGradient(p, label, up).loss - ctcBiasGradient(p, label, down).loss) / 0.0002;
    assert.ok(Math.abs(finite - analytical.gradient[i]) < 1e-6);
  });
  assert.throws(() => ctcBiasGradient([0.2, 0.7, 0.1], label, bias));
  assert.equal(editDistance('Brown', 'Boun'), 2);
});
test('real single-threaded WebAssembly model decodes two cropped lines with no network', async () => {
  const c = createCanvas(380, 120),
    ctx = c.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'black';
  ctx.font = '28px sans-serif';
  ctx.fillText('Fold the carton', 10, 40);
  ctx.fillText('Seal the box', 10, 96);
  const image = ctx.getImageData(0, 0, c.width, c.height),
    lines = segmentLines(image, inkThreshold(image));
  assert.equal(lines.length, 2);
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const session = await ort.InferenceSession.create(
    await readFile(new URL('../../assets/handwriting/en_PP-OCRv5_mobile_rec.onnx', import.meta.url)),
    { executionProviders: ['wasm'], logSeverityLevel: 3 },
  );
  try {
    const actual = [];
    for (const box of lines) {
      const prepared = prepareLine(image, box);
      const out = (
        await session.run({
          [session.inputNames[0]]: new ort.Tensor('float32', prepared.values, prepared.shape),
        })
      )[session.outputNames[0]];
      actual.push(decodeLine(out.data, out.dims[2]).text);
    }
    assert.deepEqual(actual, ['Fold the carton', 'Seal the box']);
  } finally {
    await session.release();
  }
});
test('disabled handwriting reads no assets, blank pages yield no invented text and cancellation is observable', async () => {
  const c = createCanvas(80, 50),
    ctx = c.getContext('2d');
  const raster = ctx.getImageData(0, 0, 80, 50);
  assert.deepEqual(await readVisualDetails(raster, [], { assetBase: '/assets' }), {
    connections: [],
    reads: [],
    warnings: [],
  });
  assert.deepEqual(segmentLines(raster, inkThreshold(raster)), []);
  await assert.rejects(readVisualDetails(raster, [], { assetBase: '/assets', signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
});
