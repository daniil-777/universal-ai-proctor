import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import * as ort from 'onnxruntime-web/wasm';
import { readFile } from 'node:fs/promises';
import { detectorInput, probabilityRegions, rectifyRegion } from '../../src/learned/text-detector.ts';
import { fusePaperLines, needsPaperDetection } from '../../src/learned/paper.ts';
import { levelPaper } from '../../src/learned/paper-light.ts';

const box = (x, y, width, height) => ({ x, y, width, height });
const line = (text, rect, confidence) => ({ text, box: rect, confidence });

test('DB transforms preserve source coordinates for a tilted stroke and ignore weak isolated pixels', () => {
  const width = 96,
    height = 64,
    prob = new Float32Array(width * height);
  for (let x = 15; x < 67; x++)
    for (let j = 0; j < 6; j++) prob[(18 + Math.floor((x - 15) / 5) + j) * width + x] = 0.98;
  prob[3] = 0.99;
  const regions = probabilityRegions(prob, width, height, { width: 384, height: 256 });
  assert.equal(regions.length, 1);
  const [r] = regions;
  assert.ok(r.angle > 0.14 && r.angle < 0.27);
  assert.ok(r.box.x < 64 && r.box.x + r.box.width > 264);
  assert.ok(r.box.y < 76 && r.box.y + r.box.height > 122);
  assert.throws(() => probabilityRegions(prob, 4, 4, { width: 40, height: 40 }));
});
test('image rectification pads outside the paper with white and preserves left-to-right order', () => {
  const data = new Uint8ClampedArray(8 * 6 * 4).fill(255);
  for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) data[(y * 8 + x) * 4] = 0;
  const src = { width: 8, height: 6, data };
  const patch = rectifyRegion(src, {
    cx: 4,
    cy: 3,
    width: 12,
    height: 6,
    angle: 0,
    score: 1,
    box: box(0, 0, 8, 6),
  });
  assert.equal(patch.data[0], 255);
  assert.equal(patch.data[(2 * patch.width + 3) * 4], 0);
  assert.equal(patch.data[(2 * patch.width + 8) * 4], 255);
});
test('fusing detections replaces covered junk, keeps a partial line, and adds a missing region once', () => {
  const primary = [
    line('broken', box(10, 10, 32, 12), 0.43),
    line('retain the full sentence', box(8, 40, 170, 16), 0.94),
  ];
  const candidates = [
    line('Seal', box(9, 9, 36, 14), 0.94),
    line('retain', box(9, 40, 23, 15), 0.92),
    line('Record', box(9, 70, 42, 15), 0.9),
  ];
  assert.deepEqual(
    fusePaperLines(primary, candidates).map((r) => r.text),
    ['Seal', 'retain the full sentence', 'Record'],
  );
});
test('lighting correction retains faint ink on both sides of a shadow and never shifts coordinates', () => {
  const width = 200,
    height = 110,
    data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = 4 * (y * width + x);
      data.fill(120 + x * 0.55 - (y >= 52 && y < 58 ? 24 : 0), at, at + 3);
      data[at + 3] = 255;
    }
  const paper = levelPaper({ width, height, data });
  for (const x of [30, 160])
    assert.ok(paper.data[4 * (44 * width + x)] - paper.data[4 * (54 * width + x)] > 35);
  assert.equal(paper.data.length, data.length);
});
test('native-quality workcards and an isolated line skip the page detector', () => {
  const src = { width: 200, height: 320, data: new Uint8ClampedArray(200 * 320 * 4).fill(255) };
  const good = [0, 1, 2, 3].map((i) => line('Inspect the seal', box(0, 22 * i, 110, 16), 0.96));
  assert.equal(needsPaperDetection(src, good, false), false);
  assert.equal(needsPaperDetection(src, good, true), true);
  assert.equal(needsPaperDetection({ ...src, width: 640, height: 100 }, good, true), false);
});
test('published detector executes on one CPU thread and localizes two independent rows', async () => {
  const c = createCanvas(440, 225),
    g = c.getContext('2d');
  g.fillStyle = 'white';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = 'black';
  g.font = '26px sans-serif';
  g.fillText('Inspect the carton', 26, 65);
  g.fillText('Seal the carton', 40, 161);
  const pixels = g.getImageData(0, 0, c.width, c.height);
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const model = await ort.InferenceSession.create(
    await readFile(new URL('../../assets/handwriting/PP-OCRv5_mobile_det.onnx', import.meta.url)),
    { executionProviders: ['wasm'] },
  );
  try {
    const { data, width, height } = detectorInput(pixels);
    const inputs = { [model.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, height, width]) };
    const map = (await model.run(inputs))[model.outputNames[0]];
    const regions = probabilityRegions(map.data, map.dims.at(-1), map.dims.at(-2), pixels);
    for (const y of [58, 152])
      assert.ok(regions.some((r) => r.box.y <= y && r.box.y + r.box.height >= y && r.box.width > 100));
  } finally {
    await model.release();
  }
});

test('overlapping detections cannot evict the rest of a partially covered sentence', () => {
  const primary = line('retain the complete sentence', box(8, 40, 120, 16), 0.7);
  const patch = line('retain', box(8, 40, 38, 16), 0.94);
  assert.deepEqual(fusePaperLines([primary], [patch, { ...patch, box: box(10, 40, 38, 16) }]), [primary]);
});
