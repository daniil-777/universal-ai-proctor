/**
 * Fit a domain-specific output-bias adapter directly against the frozen Paddle model's CTC loss.
 * See research/models.md for the local manifest schema and the independent evaluation units.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as ort from 'onnxruntime-web/wasm';
import { ALPHABET } from '../src/learned/alphabet.ts';
import { decodeLine, prepareLine } from '../src/learned/handwriting.ts';
import { ctcBiasGradient, editDistance } from './ctc.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const labels = new Map(ALPHABET.map((char, i) => [char, i]));
const configs = [
  {
    split: 'train',
    group: 'parcel-slip',
    fonts: ['Arial Italic', 'Courier New'],
    lines: [
      'Fold the carton',
      'Seal the parcel',
      'Scan the ID',
      'Write the code',
      'Label bin A',
      'Check lot 12',
      'Count four tabs',
      'Set the timer',
    ],
  },
  {
    split: 'train',
    group: 'display-card',
    fonts: ['Verdana', 'Times New Roman'],
    lines: [
      'Clip each card',
      'Align the edges',
      'Mark the fold',
      'Hold the ruler',
      'Fill the tray',
      'Print a label',
      'Note the date',
      'Fit both clips',
    ],
  },
  {
    split: 'validation',
    group: 'binder-card',
    fonts: ['Trebuchet MS'],
    lines: [
      'Close both rings',
      'Fill the index',
      'Mark each tab',
      'Check the cover',
      'Fold the insert',
      'Add the spine',
      'Label bin B',
      'Note its ID',
    ],
  },
  {
    split: 'test',
    group: 'desk-audit',
    fonts: ['Bradley Hand'],
    lines: [
      'Open each folder',
      'File the slip',
      'Mark the date',
      'Fit the divider',
      'Close the ring',
      'Check lot 21',
      'Seal the box',
      'Scan the label',
    ],
  },
  {
    split: 'test',
    group: 'station-card',
    fonts: ['Georgia'],
    lines: [
      'Write the time',
      'Align the ruler',
      'Count the tags',
      'Clip the card',
      'Place the seal',
      'Apply the label',
      'Inspect bin C',
      'Hold both ends',
    ],
  },
];
// On bin labels the digit 0 may be written as an unmarked round O. Simulate that ambiguity
// at render time; transcripts retain the specified inventory digits and held-out prefixes.
const tagConfigs = [
  {
    split: 'train',
    group: 'outbound-tags',
    fonts: ['Arial', 'Verdana'],
    lines: [
      'Lot 004',
      'Lot 007',
      'Bin 006',
      'Bin 005',
      'Rack 020',
      'Rack 030',
      'Bay 002',
      'Bay 008',
      'Box 040',
      'Box 090',
    ],
  },
  {
    split: 'train',
    group: 'inbound-tags',
    fonts: ['Courier New', 'Times New Roman'],
    lines: ['Tray 001', 'Tray 002', 'Job 010', 'Job 070', 'Bin 061', 'Bin 092', 'Lot 304', 'Lot 206'],
  },
  {
    split: 'validation',
    group: 'sorting-tags',
    fonts: ['Trebuchet MS'],
    lines: ['Cart 009', 'Cart 011', 'Cart 501', 'Cart 703', 'Desk 021', 'Desk 800', 'Desk 410', 'Desk 105'],
  },
  {
    split: 'test',
    group: 'cabinet-tags',
    fonts: ['Georgia'],
    lines: [
      'Shelf 008',
      'Shelf 030',
      'Shelf 101',
      'Shelf 902',
      'Shelf 065',
      'Shelf 202',
      'Shelf 040',
      'Shelf 095',
    ],
  },
  {
    split: 'test',
    group: 'dispatch-tags',
    fonts: ['Bradley Hand'],
    lines: ['Tote 003', 'Tote 100', 'Tote 051', 'Tote 902', 'Tote 804', 'Tote 260', 'Tote 007', 'Tote 062'],
  },
];
function renderedLine(text, font) {
  const scratch = createCanvas(1, 1).getContext('2d');
  scratch.font = '26px "' + font + '"';
  const canvas = createCanvas(Math.ceil(scratch.measureText(text).width) + 14, 42),
    ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f7f6f2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#36353a';
  ctx.font = scratch.font;
  ctx.fillText(text, 7, 30);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
async function* examples(manifest) {
  if (!manifest) {
    const tags = process.argv.includes('--inventory-tags');
    for (const group of tags ? tagConfigs : configs)
      for (const font of group.fonts)
        for (const text of group.lines) {
          yield {
            split: group.split,
            group: group.group,
            text,
            raster: renderedLine(tags ? text.replaceAll('0', 'O') : text, font),
          };
        }
    return;
  }
  const rows = JSON.parse(await readFile(manifest, 'utf8'));
  const groups = new Map(),
    files = new Set();
  for (const row of rows) {
    if (!['train', 'validation', 'test'].includes(row.split) || !row.group || !row.text)
      throw new Error('Specify a group, split and transcript for every crop.');
    if (groups.has(row.group) && groups.get(row.group) !== row.split)
      throw new Error('A writer/document group appears in multiple splits.');
    groups.set(row.group, row.split);
    const bytes = await readFile(resolve(dirname(manifest), row.image));
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (files.has(hash)) throw new Error('Duplicate line image in the manifest.');
    files.add(hash);
    const img = await loadImage(bytes);
    const canvas = createCanvas(img.width, img.height),
      ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    // Release each original crop after extracting the frozen CTC emissions.
    yield { ...row, raster: ctx.getImageData(0, 0, img.width, img.height) };
  }
}
function evaluate(data, bias) {
  let loss = 0,
    errors = 0,
    characters = 0,
    exact = 0;
  for (const e of data) {
    const text = decodeLine(e.prob, ALPHABET.length, bias).text;
    errors += editDistance(e.text, text);
    characters += e.text.length;
    exact += +(text === e.text);
    loss += ctcBiasGradient(e.prob, e.labels, bias).loss;
  }
  return {
    lines: data.length,
    characters,
    errors,
    exact,
    cer: +(errors / characters).toFixed(4),
    meanCTCLoss: +(loss / data.length).toFixed(4),
  };
}
const manifestIdx = process.argv.indexOf('--manifest');
const rows = examples(manifestIdx === -1 ? null : process.argv[manifestIdx + 1]);
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';
const session = await ort.InferenceSession.create(
  await readFile(resolve(directory, '../assets/handwriting/en_PP-OCRv5_mobile_rec.onnx')),
  { executionProviders: ['wasm'], logSeverityLevel: 3 },
);
const dataset = [];
try {
  for await (const row of rows) {
    const { raster, text } = row;
    const line = prepareLine(raster, { x: 0, y: 0, width: raster.width, height: raster.height });
    if (!line) throw new Error('Crop must contain a single supported text line.');
    const sequence = Array.from(text, (c) => labels.get(c));
    if (sequence.includes(undefined))
      throw new Error('Transcript contains a character outside the frozen model alphabet.');
    const out = (
      await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', line.values, line.shape) })
    )[session.outputNames[0]];
    dataset.push({ split: row.split, group: row.group, text, labels: sequence, prob: out.data });
  }
} finally {
  await session.release();
}
const train = dataset.filter((e) => e.split === 'train'),
  validation = dataset.filter((e) => e.split === 'validation'),
  test = dataset.filter((e) => e.split === 'test');
if (![train, validation, test].every((part) => part.length))
  throw new Error('Use all three splits to fit and evaluate the adapter.');
const zero = Array(ALPHABET.length).fill(0),
  bias = [...zero];
let best = [...zero],
  bestLoss = evaluate(validation, zero).meanCTCLoss,
  epoch = 0;
for (let i = 1; i <= 25; i++) {
  const gradient = new Float64Array(bias.length);
  for (const e of train) {
    const sample = ctcBiasGradient(e.prob, e.labels, bias);
    sample.gradient.forEach((g, k) => {
      gradient[k] += g;
    });
  }
  for (let k = 0; k < bias.length; k++)
    bias[k] = Math.min(1.5, Math.max(-1.5, bias[k] - 0.55 * (gradient[k] / train.length + 0.025 * bias[k])));
  const quality = evaluate(validation, bias).meanCTCLoss;
  if (quality < bestLoss) {
    bestLoss = quality;
    best = [...bias];
    epoch = i;
  }
}
const report = {
  trainingLines: train.length,
  validationLines: validation.length,
  groups: [...new Set(dataset.map((e) => e.group))],
  model: 'en_PP-OCRv5_mobile_rec',
  selectedEpoch: epoch,
  parameters: ALPHABET.length,
  base: evaluate(test, zero),
  tuned: evaluate(test, best),
};
const outIndex = process.argv.indexOf('--output');
if (outIndex !== -1) {
  await writeFile(
    process.argv[outIndex + 1],
    JSON.stringify(
      { version: 1, model: report.model, logBias: best.map((v) => +v.toFixed(6)), evaluation: report },
      null,
      2,
    ) + '\n',
  );
}
console.log(JSON.stringify(report, null, 2));
