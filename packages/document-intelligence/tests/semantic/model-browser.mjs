/** Real browser-worker capability and latency benchmark. Every response comes from the pinned ONNX model. */
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { cpus, tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { prepareSemanticAssets } from '../../scripts/prepare-semantic-assets.mjs';
import { MODEL_ID, MODEL_REVISION, TRANSFORMERS_VERSION, ORT_VERSION } from '../../assets/semantic/pack.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const staged = process.env.CUEVERIS_SEMANTIC_TEST_ASSETS || await mkdtemp(join(tmpdir(), 'cueveris-semantic-browser-'));
const filters = process.argv.slice(2);
const backends = filters.length ? filters : ['webgpu', 'auto-gpu-failure', 'auto-no-gpu', 'wasm', 'tile-reference'];
const flatCases = [
  ['cold-white', 'Describe this image.', null, 'blank'],
  ['cold-black-wide', 'Describe this image.', null, 'black-wide'],
  ['cold-low-contrast', 'Describe this image.', null, 'near-flat'],
];
const cases = [
  ['ordered-actions', 'Work card: Fold the carton. Seal the carton. Attach the label. Which action immediately follows folding? Answer with the action only.', /seal/i],
  ['separate-stations', 'The green rack holds clean tools. The blue rack holds used tools. Which rack holds used tools? Answer with one color.', /\bblue\b/i],
  ['precondition', 'The work instruction says: Do not close the lid until the green indicator is on. What color must the indicator be before closing the lid? Answer with one color.', /^(?:the (?:indicator (?:must|should) be )?)?green(?: indicator)?[.!]?$/i],
  ['insufficient-evidence', 'Work card: Fold the sleeve. How long must the sleeve be left to dry? If this is not specified, answer UNKNOWN.', /unknown|not (?:specified|mentioned|stated|provided|given)|no (?:time|information)/i],
  ['unlabeled-photo', 'Name the main object in this photograph. Use three words or fewer.', /coffee|mug|cup/i, 'photo'],
  ['photo-without-process', 'Is a printed workflow with a sequence of steps visible in this photograph? Answer yes or no.', /^no\b/i, 'photo'],
  ['arrow-right', 'Which way does the arrow point? Answer left or right.', /\bright\b/i, 'right'],
  ['arrow-left', 'Which way does the arrow point? Answer left or right.', /\bleft\b/i, 'left'],
  ['no-visible-text', 'Read the printed text in this picture. If there is no text, answer NONE.', /none|no (?:printed )?text/i, 'blank'],
  ['post-image-text', 'Work card: Fold the carton. Seal the carton. Attach the label. Which action immediately follows folding? Answer with the action only.', /seal/i],
  ['numbered-copy', 'Work card\nStep 1: Fold the carton\nStep 2: Seal the carton\nStep 3: Attach the label\nCopy the words written in step 2.', /seal/i],
  ['structured-field', 'Clean rack: green.\nUsed rack: blue.\nWhat color is the used rack? Give only the color.', /\bblue\b/i],
  ['quote-absent-duration', 'Work card: "Fold the sleeve." Quote the words that specify a drying duration. Answer NONE if the card contains no duration. Do not guess.', /^(?:none|unknown|no (?:time|duration)(?: is)? (?:specified|mentioned|given))[.!]?$/i],
  ['visible-caption', 'What objects are visible? Describe only what you see in one sentence.', /^(?![\s\S]*\btea\b)[\s\S]*\b(?:coffee|mug|cup)\b/i, 'photo'],
  ['warm-photo-repeat-1', 'Name the main object in this photograph. Use three words or fewer.', /coffee|mug|cup/i, 'photo'],
  ['warm-photo-repeat-2', 'Name the main object in this photograph. Use three words or fewer.', /coffee|mug|cup/i, 'photo'],
  ['warm-photo-repeat-3', 'Name the main object in this photograph. Use three words or fewer.', /coffee|mug|cup/i, 'photo'],
];
// Change only the test harness to simulate a browser where the worker has no GPU adapter.
const worker = `if (new URL(location.href).searchParams.has('noGpu')) Object.defineProperty(navigator, 'gpu', { value: undefined });
if (new URL(location.href).searchParams.has('failGpu') && navigator.gpu) {
  const original = navigator.gpu.requestAdapter.bind(navigator.gpu);
  let probed = false;
  Object.defineProperty(navigator.gpu, 'requestAdapter', { value: (...args) => {
    if (probed) return Promise.reject(new Error('Simulated WebGPU adapter initialization failure'));
    probed = true; return original(...args);
  }});
}
const engine = import('/src/semantic/inference.ts');
self.onmessage = async ({data}) => {
  const phases = [];
  const start = performance.now();
  try {
    const { generateInBrowser } = await engine;
    const result = await generateInBrowser(data, {assetBase: '/readers', onProgress: event => {
      if (phases.at(-1)?.phase !== event.phase || phases.at(-1)?.backend !== event.backend) phases.push({phase:event.phase,backend:event.backend,time:Math.round(performance.now())});
    }});
    self.postMessage({result, phases});
  } catch (e) {self.postMessage({error: e.stack || String(e), errorName:e.name, elapsedMs: Math.round(performance.now()-start), phases})}
};`;
const seen = [];
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    seen.push(path);
    if (process.env.CUEVERIS_SEMANTIC_DEBUG) console.error(req.method, path);
    let body, disk;
    if (path === '/') body = '<!doctype html><title>In-browser semantic reader evaluation</title>';
    else if (path === '/worker.mjs') body = worker;
    else if (path === '/tile-reference.mjs') disk = join(root, 'tests/semantic/tile-reference.mjs');
    else if (['/src/semantic/inference.ts', '/src/semantic/visual-detail.ts'].includes(path)) body = stripTypeScriptTypes(await readFile(join(root, path), 'utf8'));
    else if (path === '/assets/semantic/pack.mjs') disk = join(root, path);
    else if (path === '/photo.jpg') disk = join(root, 'tests/semantic/coffee.jpg');
    else if (path.startsWith('/readers/semantic/')) {
      disk = resolve(staged, path.slice('/readers/'.length));
      if (!disk.startsWith(resolve(staged) + sep)) throw new Error('Invalid path');
    } else {res.writeHead(404).end(); return;}
    const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.jpg': 'image/jpeg' };
    const size = disk ? (await stat(disk)).size : Buffer.byteLength(body);
    res.writeHead(200, { 'Content-Type': types[extname(path)] || (body ? 'text/html' : 'application/octet-stream'), 'Content-Length': size });
    if (disk) createReadStream(disk).pipe(res); else res.end(body);
  } catch { res.writeHead(404).end(); }
});

let browser;
try {
  await prepareSemanticAssets(staged);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
  const record = {
    model: MODEL_ID, revision: MODEL_REVISION, transformers: TRANSFORMERS_VERSION, onnxRuntime: ORT_VERSION,
    browser: browser.version(), cpu: cpus()[0].model, date: new Date().toISOString(), runs: [],
    condition: 'Production browser worker with the pre-letterbox visual-detail guard.',
    rubric: 'Reference checks are applied to recorded answers; an open coffee caption asserting tea fails. Timing repeats and forced fallback runs are excluded from the unique quality denominator.',
  };
  for (const mode of backends) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const forbidden = [];
    await context.route('**/*', (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== origin || request.method() !== 'GET' || request.postData()) {
        forbidden.push(request.method() + ' ' + request.url());
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    if (process.env.CUEVERIS_SEMANTIC_DEBUG) page.on('console', (msg) => console.error(msg.type(), msg.text().slice(0, 300)));
    await page.goto(origin);
    const gpu = await page.evaluate(async () => {
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) return null;
      return { vendor: adapter.info.vendor, architecture: adapter.info.architecture, description: adapter.info.description, fallback: adapter.info.isFallbackAdapter };
    });
    const run = { mode, gpu, cases: [], forbidden };
    record.runs.push(run);
    if (['webgpu', 'auto-gpu-failure', 'tile-reference'].includes(mode) && !gpu) { run.skipped = 'No WebGPU adapter exposed by this browser'; await context.close(); continue; }
    if (mode === 'tile-reference') {
      const trial = await page.evaluate(async () => {
        const photo = await (await fetch('/photo.jpg')).blob();
        const worker = new Worker('/tile-reference.mjs', { type: 'module' });
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { worker.terminate(); reject(new Error('Tile comparison timed out')); }, 120000);
          worker.onmessage = ({ data }) => { clearTimeout(timer); worker.terminate(); data.error ? reject(new Error(data.error)) : resolve(data); };
          worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
          worker.postMessage(photo);
        });
      });
      assert.deepEqual(new Set(trial.trials.map((t) => t.tiles)), new Set([1, 5]));
      assert.deepEqual(forbidden, []);
      record.runs.pop();
      record.tileExperiment = trial;
      console.log(JSON.stringify({mode, ...trial}));
      await context.close();
      continue;
    }
    const challenge = mode.startsWith('auto-') ? cases.slice(0, 1) : [...flatCases, ...cases];
    for (const [id, prompt, expected, picture] of challenge) {
      const start = seen.length;
      const offline = id === 'warm-photo-repeat-3';
      if (offline) await context.setOffline(true);
      const response = await page.evaluate(async ({ prompt, picture, mode }) => {
        if (!window.documentEngine) window.documentEngine = new Worker('/worker.mjs' + (mode === 'auto-no-gpu' ? '?noGpu' : mode === 'auto-gpu-failure' ? '?failGpu' : ''), { type: 'module' });
        let image;
        if (picture === 'photo') image = window.coffeePhoto ??= await (await fetch('/photo.jpg')).blob();
        else if (picture) {
          const canvas = document.createElement('canvas'); canvas.width = 360; canvas.height = picture === 'black-wide' ? 60 : 240;
          const c = canvas.getContext('2d'); c.fillStyle = picture === 'black-wide' ? 'black' : 'white'; c.fillRect(0, 0, canvas.width, canvas.height);
          if (picture === 'near-flat') {
            const pixels = c.getImageData(0, 0, canvas.width, canvas.height);
            for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = 244 + (i % 7);
            c.putImageData(pixels, 0, 0);
          }
          if (picture === 'left' || picture === 'right') {
            if (picture === 'left') {c.translate(360, 0); c.scale(-1, 1);}
            c.fillStyle = '#184b86'; c.beginPath(); c.moveTo(35, 96); c.lineTo(215, 96); c.lineTo(215, 52); c.lineTo(325, 120); c.lineTo(215, 188); c.lineTo(215, 144); c.lineTo(35, 144); c.fill();
          }
          image = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        }
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Worker timed out')), 180000);
          window.documentEngine.onmessage = ({data}) => { clearTimeout(timer); resolve(data); };
          window.documentEngine.onerror = (event) => { clearTimeout(timer); reject(new Error(event.message)); };
          window.documentEngine.postMessage({ prompt, image, backend: mode.startsWith('auto-') ? 'auto' : mode, maxTokens: 20 });
        });
      }, { prompt, picture, mode });
      const requests = seen.slice(start);
      const files = requests.filter((path) => path.endsWith('.onnx')).map((path) => path.split('/').pop());
      if (id.startsWith('cold-') || id === 'no-visible-text') {
        assert.equal(response.errorName, 'InsufficientVisualEvidenceError');
        assert.deepEqual(requests.filter((path) => path.startsWith('/readers/semantic/')), []);
        assert.ok(!response.phases.some((event) => event.phase === 'generating'));
        const result = { id, prompt, abstained: true, accepted: true, elapsedMs: response.elapsedMs, weightRequests: files };
        run.cases.push(result);
        console.log(JSON.stringify({mode, ...result}));
        continue;
      }
      if (response.error) throw new Error(response.error);
      const { text, backend, elapsedMs } = response.result;
      const result = { id, prompt, backend, elapsedMs, text, accepted: expected.test(text), weightRequests: files };
      if (offline) {
        result.networkOffline = true;
        assert.equal(seen.length, start);
        await context.setOffline(false);
      }
      run.cases.push(result);
      console.log(JSON.stringify({ mode, ...result }));
      assert.equal(backend, mode.startsWith('auto-') ? 'wasm' : mode);
      assert.ok(text);
      assert.ok(response.phases.some((event) => event.phase === 'generating'));
      if (id === 'unlabeled-photo' || id.startsWith('warm-photo-repeat')) assert.ok(result.accepted);
      if (mode === 'auto-gpu-failure') assert.ok(response.phases.some((event) => event.backend === 'webgpu'));
      if (id === 'ordered-actions') {
        assert.ok(files.some((file) => file.includes('decoder')));
        assert.ok(!files.some((file) => file.includes('vision')));
      }
      if (id === 'unlabeled-photo') assert.ok(files.some((file) => file.includes('vision')));
      if (id === 'post-image-text') assert.deepEqual(files, []);
    }
    assert.deepEqual(forbidden, []);
    if (mode === 'webgpu' || mode === 'wasm') {
      const unique = run.cases.filter((c) => !c.id.startsWith('cold-') && !c.id.startsWith('warm-photo-repeat') && c.id !== 'post-image-text');
      const repeats = run.cases.filter((c) => c.id.startsWith('warm-photo-repeat')).map((c) => c.elapsedMs).sort((a,b) => a-b);
      run.summary = { qualityPassed: unique.filter((c) => c.accepted).length, qualityUniquePrompts: unique.length,
        warmPhotoMedianMs: repeats[Math.floor(repeats.length / 2)], identicalPhotoRepeats: repeats.length,
        coldFlatFramesAbstained: run.cases.filter((c) => c.id.startsWith('cold-') && c.abstained).length };
    }
    await context.close();
  }
  if (process.env.CUEVERIS_SEMANTIC_METRICS) await writeFile(process.env.CUEVERIS_SEMANTIC_METRICS, JSON.stringify(record, null, 2) + '\n');
} finally {
  await browser?.close();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  if (!process.env.CUEVERIS_SEMANTIC_TEST_ASSETS) await rm(staged, { recursive: true, force: true });
}
