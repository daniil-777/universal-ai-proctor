import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generateInBrowser } from '../../src/semantic/inference.ts';
import { hasVisualDetail } from '../../src/semantic/visual-detail.ts';
import { prepareSemanticAssets } from '../../scripts/prepare-semantic-assets.mjs';
import { MODEL_DIRECTORY } from '../../assets/semantic/pack.mjs';
import files from '../../assets/semantic/files.json' with { type: 'json' };

test('an explicit offline checkpoint with damaged weights fails without publishing partial files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cueveris-invalid-checkpoint-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const offline = join(root, 'source'), output = join(root, 'output');
  await mkdir(join(offline, 'onnx'), { recursive: true });
  await Promise.all(files.filter((f) => f.file.endsWith('.onnx')).map((f) => writeFile(join(offline, f.file), 'broken')));
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected external download'); });
  await assert.rejects(prepareSemanticAssets(output, { modelDirectory: offline }), /SHA-256/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await readdir(join(output, 'semantic', MODEL_DIRECTORY, 'onnx')), []);
});

test('generation rejects URL images, malformed limits, unsupported backends, and a non-worker context before model loading', async () => {
  const options = { assetBase: '/readers' };
  await assert.rejects(generateInBrowser({ prompt: 'Read', image: 'https://example.com/photo.jpg' }, options), /local image Blob/);
  await assert.rejects(generateInBrowser({ prompt: 'Read', maxTokens: NaN }, options), /maxTokens/);
  await assert.rejects(generateInBrowser({ prompt: 'Read', backend: 'remote' }, options), /backend/);
  await assert.rejects(generateInBrowser({ prompt: ' ' }, options), /prompt/);
  await assert.rejects(generateInBrowser({ prompt: 'Read' }, options), /dedicated browser worker/);
});

test('a worker rejects cross-origin, credential-bearing and non-HTTP asset roots before making any request', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: new URL('https://cueveris.test/worker.js'), configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'location', original);
    else delete globalThis.location;
  });
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  for (const assetBase of ['https://vendor.example/assets', 'https://user@cueveris.test/assets', 'file:///models', '/models?route=elsewhere']) {
    await assert.rejects(generateInBrowser({prompt:'Read this.'}, {assetBase}), /same-origin HTTP/);
  }
  assert.equal(network.mock.callCount(), 0);
});

test('the thumbnail guard tolerates weak scan noise and isolated defects while preserving sparse and colored evidence', () => {
  const width = 400, height = 60;
  const data = new Uint8ClampedArray(width * height * 4);
  const image = { width, height, data };
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 245 + i % 8;
    data[i + 3] = 255;
  }
  assert.equal(hasVisualDetail(image), false);
  for (const p of [8, 2400, 18884]) data.fill(0, p * 4, p * 4 + 3);
  assert.equal(hasVisualDetail(image), false);
  for (let x = 200; x < 213; x++) data[(3 * width + x) * 4 + 2] = 190;
  assert.equal(hasVisualDetail(image), true);
});
