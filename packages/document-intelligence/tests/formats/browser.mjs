import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { prepareDocumentAssets } from '../../scripts/prepare-assets.mjs';
import { bpmnFixture, mixedPdf, slideFixture, wordFixture, drawioFixture, tiffFixture } from './fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const temp = await mkdtemp(join(tmpdir(), 'cueveris-reader-browser-')),
  dist = join(temp, 'dist');
const assets = process.env.CUEVERIS_READER_ASSETS || join(temp, 'document-readers');
const examples = process.argv.includes('--write-examples') ? join(root, 'examples', 'formats') : undefined;
let browser, server;
try {
  if (!process.env.CUEVERIS_READER_ASSETS) await prepareDocumentAssets(assets);
  await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: dist,
      emptyOutDir: false,
      target: 'es2022',
      modulePreload: false,
      rollupOptions: {
        input: {
          page: join(root, 'tests/formats/browser.html'),
          browserWorker: join(root, 'tests/formats/browser-worker.ts'),
        },
        output: { entryFileNames: 'assets/[name].js' },
      },
    },
  });
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.wasm': 'application/wasm',
    '.gz': 'application/octet-stream',
  };
  server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'),
      isAsset = url.pathname.startsWith('/document-readers/');
    const base = isAsset ? assets : dist,
      path = resolve(base, '.' + (isAsset ? url.pathname.slice('/document-readers'.length) : url.pathname));
    if (req.method !== 'GET' || !path.startsWith(resolve(base) + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const data = await readFile(path);
      res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }).end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true,
  });
  const page = await browser.newPage(),
    forbidden = [],
    errors = [];
  await page.route('**/*', async (route) => {
    const r = route.request();
    if (r.url().startsWith(origin + '/') && r.method() === 'GET') await route.continue();
    else {
      forbidden.push([r.method(), r.url()]);
      await route.abort();
    }
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin + '/tests/formats/browser.html');
  await page.waitForFunction(() => typeof window.readLocalDocument === 'function');
  const scan = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 310;
    const c = canvas.getContext('2d');
    c.fillStyle = 'white';
    c.fillRect(0, 0, 1000, 310);
    c.fillStyle = 'black';
    c.font = 'bold 38px Arial';
    c.fillText('3. Inspect the calibration label', 32, 90);
    c.font = '34px Arial';
    c.fillText('4. Record the serial number', 32, 180);
    const pixels = c.getImageData(0, 0, 1000, 310).data,
      gray = new Uint8Array(310000);
    for (let i = 0; i < gray.length; i++) gray[i] = pixels[i * 4];
    let packed = '';
    for (let i = 0; i < gray.length; i += 8192) packed += String.fromCharCode(...gray.subarray(i, i + 8192));
    return { width: 1000, height: 310, gray: btoa(packed), png: canvas.toDataURL('image/png').split(',')[1] };
  });
  const png = Buffer.from(scan.png, 'base64'),
    raw = { ...scan, gray: Buffer.from(scan.gray, 'base64') },
    pdf = mixedPdf(raw),
    tiff = tiffFixture(raw);
  const run = (name, bytes, action, pageNumber) =>
    page.evaluate(
      (args) => window.readLocalDocument(...args),
      [name, Buffer.from(bytes).toString('base64'), action, pageNumber],
    );
  const elapsed = {};
  async function timed(name, bytes) {
    const start = performance.now(),
      result = await run(name, bytes);
    elapsed[name] = Math.round(performance.now() - start);
    console.log(name, elapsed[name] + ' ms', result.blocks.length + ' blocks', result.warnings);
    return result;
  }
  const photo = await timed('calibration-card.png', png);
  assert.ok(
    photo.blocks.some(
      (b) => b.method === 'ocr' && b.confidence > 0.65 && /record the serial number/i.test(b.text),
    ),
    JSON.stringify(photo),
  );
  assert.ok(photo.blocks.every((b) => b.bbox && b.bbox.every((n) => n >= 0 && n <= 1)));
  const mixed = await timed('mixed-inspection-guide.pdf', pdf);
  assert.equal(mixed.pages, 3);
  assert.ok(
    mixed.blocks.some((b) => b.page === 1 && b.method === 'native' && /Mount the lens/.test(b.text)),
    JSON.stringify(mixed),
  );
  assert.ok(!mixed.blocks.some((b) => b.page === 1 && b.method === 'ocr'));
  for (const number of [2, 3])
    assert.ok(
      mixed.blocks.some((b) => b.page === number && b.method === 'ocr' && /calibration label/i.test(b.text)),
      JSON.stringify(mixed),
    );
  assert.ok(
    mixed.blocks.some((b) => b.page === 3 && b.method === 'native' && /cleaned optical unit/.test(b.text)),
  );
  const preview = await run('mixed.pdf', pdf, 'preview', 2);
  assert.ok(preview.width > 600 && preview.height > 800 && preview.width * preview.height < 3_600_000);
  const office = await timed('inspection-workcard.docx', wordFixture(png));
  assert.ok(
    office.blocks.some((b) => b.method === 'ocr' && /serial number/i.test(b.text) && !b.bbox),
    JSON.stringify(office),
  );
  assert.ok(office.blocks.some((b) => b.kind === 'table' && b.cells[0] === 'Mount'));
  const slides = await timed('inspection-flow.pptx', slideFixture());
  assert.ok(slides.blocks.some((b) => b.kind === 'diagram' && b.text.includes(' → ')));
  const flow = await timed(
    'upward-packing-flow.png',
    await readFile(join(root, 'examples/handwriting-and-flow/upward-packing-flow.png')),
  );
  const edges = flow.blocks.filter((b) => b.kind === 'diagram').map((b) => b.text);
  assert.ok(
    edges.includes('Fold the carton → Seal the carton') &&
      edges.includes('Seal the carton → Apply the label'),
    JSON.stringify(flow),
  );
  const documentScan = await timed('rotated-two-page.tif', tiff);
  assert.equal(documentScan.pages, 2);
  for (const number of [1, 2])
    assert.ok(
      documentScan.blocks.some((b) => b.page === number && /serial number/i.test(b.text)),
      JSON.stringify(documentScan),
    );
  const tiffPreview = await run('scan.tif', tiff, 'preview', 2);
  assert.deepEqual([tiffPreview.width, tiffPreview.height], [raw.width, raw.height]);
  const offMain = await run('mixed.pdf', pdf, 'worker');
  assert.ok(
    offMain.blocks.some((b) => b.page === 3 && b.method === 'ocr' && /serial number/i.test(b.text)),
    JSON.stringify(offMain),
  );
  assert.equal(await run('cancel.png', png, 'cancel'), true);
  assert.deepEqual(forbidden, []);
  assert.deepEqual(errors, []);
  if (examples) {
    await mkdir(examples, { recursive: true });
    for (const [name, bytes] of [
      ['calibration-card.png', png],
      ['rotated-two-page.tif', tiff],
      ['mixed-inspection-guide.pdf', pdf],
      ['inspection-workcard.docx', wordFixture(png)],
      ['inspection-flow.pptx', slideFixture()],
      ['quality-gate.bpmn', bpmnFixture],
      ['inspection-flow.drawio', drawioFixture()],
    ])
      await writeFile(join(examples, name), bytes);
  }
  console.log(
    JSON.stringify({
      chromium: browser.version(),
      elapsedMs: elapsed,
      blockedExternalRequests: forbidden.length,
      pageErrors: errors.length,
    }),
  );
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(temp, { recursive: true, force: true });
}
