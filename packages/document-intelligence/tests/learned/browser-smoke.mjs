/**
 * Real Chromium/WASM inference using only locally fulfilled same-origin assets.
 * Run from the Cueveris repository with Chrome and the package development dependencies installed.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { stageHandwritingAssets } from '../../scripts/stage-handwriting-assets.mjs';

const fixture = process.argv[2] ? await readFile(process.argv[2]) : null;
const root = fileURLToPath(new URL('../../', import.meta.url)),
  origin = 'http://localhost:8843';
const staged = await mkdtemp(join(tmpdir(), 'cueveris-handwriting-smoke-'));
let browser;
try {
  await stageHandwritingAssets(staged);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  const requests = [],
    blocked = [];
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    requests.push(url.pathname);
    if (url.origin !== origin || request.method() !== 'GET') {
      blocked.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<title>Cueveris local model test</title>' });
    if (url.pathname === '/sample.jpg' && fixture)
      return route.fulfill({ contentType: 'image/jpeg', body: fixture });
    if (url.pathname === '/assets/handwriting/trocr-pack.mjs')
      return route.fulfill({
        contentType: 'text/javascript',
        body: await readFile(join(root, 'assets', 'handwriting', 'trocr-pack.mjs')),
      });
    if (/^\/learned\/[a-z-]+\.(ts|mjs)$/.test(url.pathname)) {
      const source = await readFile(join(root, 'src', 'learned', basename(url.pathname)), 'utf8');
      return route.fulfill({
        contentType: 'text/javascript',
        body: url.pathname.endsWith('.ts') ? stripTypeScriptTypes(source) : source,
      });
    }
    if (/^\/handwriting\/(trocr\/)?[\w.-]+$/.test(url.pathname)) {
      const contentType = url.pathname.endsWith('.mjs')
        ? 'text/javascript'
        : url.pathname.endsWith('.wasm')
          ? 'application/wasm'
          : 'application/octet-stream';
      return route.fulfill({ contentType, body: await readFile(join(staged, url.pathname.slice(1))) });
    }
    blocked.push(url.href);
    return route.abort();
  });
  await page.goto(origin);
  const result = await page.evaluate(async (external) => {
    const { readVisualDetails } = await import('/learned/index.ts');
    const c = document.createElement('canvas');
    c.width = 440;
    c.height = 100;
    const g = c.getContext('2d');
    if (external) {
      const clip = new Image();
      clip.src = '/sample.jpg';
      await clip.decode();
      c.width = clip.naturalWidth;
      c.height = clip.naturalHeight;
      g.drawImage(clip, 0, 0);
    } else {
      g.fillStyle = 'white';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = 'black';
      g.font = '32px Arial';
      g.fillText('Fold the carton', 10, 40);
      g.fillText('Seal the box', 10, 88);
    }
    const raster = g.getImageData(0, 0, c.width, c.height);
    const runs = [];
    for (let i = 0; i < 2; i++) {
      const start = performance.now();
      const r = await readVisualDetails(raster, [], { assetBase: '/', handwriting: true });
      runs.push({
        ms: Math.round(performance.now() - start),
        text: r.reads.map((v) => v.text),
        warnings: r.warnings,
      });
    }
    return runs;
  }, !!fixture);
  assert.deepEqual(blocked, []);
  const models = requests.filter((v) => v.endsWith('.onnx'));
  assert.equal(new Set(models).size, models.length);
  assert.ok(models.length >= 1);
  assert.ok(requests.some((v) => v.endsWith('.wasm')));
  assert.deepEqual(result[0].text, result[1].text);
  if (!fixture) {
    assert.deepEqual(result[0].text, ['Fold the carton', 'Seal the box']);
    assert.deepEqual(result[0].warnings, []);
    assert.equal(models.length, 1);
  }
  const iamExample =
    fixture &&
    createHash('sha256').update(fixture).digest('hex') ===
      '5c3de1e3aa4cf2e9dce2c06f7746f004921626b9cbd3c4d61ed859b1968c46aa';
  if (iamExample && models.length === 3)
    assert.ok(
      result[0].warnings.some((v) => v.includes('“Mr. Brown commented icily.”')),
      'Expected the reference wording in the advanced reading.',
    );
  console.log(
    JSON.stringify(
      { runs: result, status: 'passed', foreignRequests: blocked.length, modelLoads: models.length },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await rm(staged, { recursive: true, force: true });
}
