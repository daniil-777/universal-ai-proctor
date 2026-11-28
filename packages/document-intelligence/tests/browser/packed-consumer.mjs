/** Install a real tarball in an empty Vite project and exercise only public browser exports over static HTTP. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const work = await mkdtemp(join(process.env.CUEVERIS_PACKED_TEST_DIR || tmpdir(), 'cueveris-packed-consumer-'));
const app = join(work, 'app');
const node = process.execPath;
const run = async (cmd, args, cwd, env = process.env) => {
  try { return await execute(cmd, args, { cwd, env, maxBuffer: 8 * 1024 * 1024 }); }
  catch (error) { throw new Error([cmd + ' ' + args.join(' '), error.stdout, error.stderr].filter(Boolean).join('\n')); }
};
await mkdir(app);
let server, browser;
try {
  let archive = process.argv[2] && resolve(process.argv[2]);
  if (!archive) {
    const packed = await run('npm', ['pack', '--silent', '--pack-destination', work], root);
    archive = join(work, packed.stdout.trim().split('\n').at(-1));
  }
  await writeFile(join(app, 'package.json'), JSON.stringify({
    name: 'cueveris-clean-consumer', version: '1.0.0', private: true, type: 'module',
    dependencies: { '@cueveris/document-intelligence': 'file:' + archive, vite: '6.4.3' },
  }));
  // No workspace dependencies, directory aliases, pre-existing node_modules, or app backend.
  await run('npm', ['install', '--no-fund', '--no-audit', '--ignore-scripts', '--prefer-offline'], app);
  const pkg = join(app, 'node_modules/@cueveris/document-intelligence');
  const manifest = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
  assert.equal(manifest.exports['./browser'].import, './dist/browser/index.js');
  for (const file of ['browser/index.js', 'browser/documents.worker.js', 'browser/semantic.worker.js', 'semantic/inference.js']) {
    assert.ok((await stat(join(pkg, 'dist', file))).size > 0);
  }
  await writeFile(join(app, 'stage.mjs'), `import { prepareDocumentAssets } from '@cueveris/document-intelligence/prepare-assets'; await prepareDocumentAssets('./public/readers');`);
  await run(node, ['stage.mjs'], app);
  assert.match(await readFile(join(app, 'public/readers/licenses/document-worker-LICENSE.txt'), 'utf8'), /pdfjs-dist/);
  await writeFile(join(app, 'index.html'), '<!doctype html><title>Clean package consumer</title><script type="module" src="/main.js"></script>');
  await writeFile(join(app, 'main.js'), `import { createBrowserDocumentEngine } from '@cueveris/document-intelligence/browser';
import {extractDocumentFields} from '@cueveris/document-intelligence/fields';
const engine=createBrowserDocumentEngine({ assetBase:'/readers/', backend:'wasm' });
globalThis.shop = {
  async native(){
    const file=new File(['# Packing work card\\n\\nStep 1 — Fold the carton\\nActions: Fold the carton along the scored lines.\\n\\nStep 2 — Apply the label\\nActions: Apply the label to the sealed carton.'], 'packing.md', {type:'text/markdown'});
    const {guide}=await engine.importDocuments([file],{signal:AbortSignal.timeout(90000)});
    return {stages: guide.graph.stages.map(s=>s.title),sources:guide.sources.map(s=>s.name)};
  },
  async mixed(bytes){
    const file=new File([Uint8Array.from(bytes)],'mixed.pdf',{type:'application/pdf'});
    const {guide}=await engine.importDocuments([file],{signal:AbortSignal.timeout(90000)});
    const source=guide.sources[0];
    return {pages:source.pages,blocks:source.blocks.map(b=>({method:b.method,page:b.page,text:b.text})),warnings:source.warnings};
  },
  async receipt(bytes){
    const file=new File([Uint8Array.from(bytes)],'paper-receipt.jpg',{type:'image/jpeg'});
    const {guide}=await engine.importDocuments([file],{signal:AbortSignal.timeout(90000)});
    return extractDocumentFields(guide.sources[0]).map(({label,value})=>[label,value]);
  },
  async photo(bytes){
    const image=new Blob([Uint8Array.from(bytes)],{type:'image/jpeg'});
    const source={id:'example',name:'unlabeled.jpg',pages:1,bytes:image.size,blocks:[],warnings:[]};
    return engine.reviewPage(source,1,'figure',{image,policy:'requested',signal:AbortSignal.timeout(90000)});
  }
};`);
  // A consumer with a browser ESM worker can also use an explicit worker output format.
  if (process.env.CUEVERIS_PACKED_ES_WORKERS) {
    await writeFile(join(app, 'vite.config.mjs'), 'export default {worker:{format:"es"}};');
  }
  await run(node, ['node_modules/vite/bin/vite.js', 'build'], app);
  const output = join(app, 'dist');
  const requests = [];
  server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      requests.push(path);
      if (process.env.CUEVERIS_PACKED_DEBUG) console.error(req.method,path);
      const file = resolve(output, '.' + (path === '/' ? '/index.html' : path));
      if (!file.startsWith(output + sep)) throw new Error('Out of bounds');
      const size = (await stat(file)).size;
      const mime = { '.json':'application/json', '.js':'text/javascript', '.mjs':'text/javascript', '.wasm':'application/wasm', '.html':'text/html' };
      res.writeHead(200, {'Content-Type':mime[extname(file)] || 'application/octet-stream', 'Content-Length':size});
      createReadStream(file).pipe(res);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel:'chrome', headless:true });
  const context = await browser.newContext({serviceWorkers:'block'});
  const violations = [];
  await context.route('**/*', (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin || req.method() !== 'GET' || url.pathname.startsWith('/api/') || req.postData()) {
      violations.push(req.method() + ' ' + url.href);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  if (process.env.CUEVERIS_PACKED_DEBUG) page.on('console',(msg)=>console.error(msg.type(),msg.text().slice(0,300)));
  await page.goto(origin);
  await page.waitForFunction(() => !!window.shop, undefined, {timeout:30000});
  const native = await page.evaluate(() => window.shop.native());
  assert.deepEqual(native.sources, ['packing.md']);
  assert.deepEqual(native.stages, ['Fold the carton', 'Apply the label']);
  const pdf = await readFile(join(pkg, 'examples/formats/mixed-inspection-guide.pdf'));
  const mixed = await page.evaluate((data) => window.shop.mixed(data), [...pdf]);
  assert.equal(mixed.pages, 3);
  assert.ok(mixed.blocks.some((b) => b.method === 'native'));
  for (const number of [2, 3]) assert.ok(mixed.blocks.some((b) => b.page === number && b.method === 'ocr' && /calibration label/i.test(b.text)), JSON.stringify(mixed));
  assert.ok(!requests.some((path) => path.includes('/semantic/')));
  const fixture = await readFile(join(pkg, 'tests/semantic/coffee.jpg'));
  const fig = await page.evaluate((data) => window.shop.photo(data), [...fixture]);
  assert.equal(fig.method, 'browser-model');
  assert.equal(fig.backend, 'wasm');
  assert.match(fig.proposals[0].quote, /cup|coffee|mug/i);
  const models = requests.filter((s) => s.endsWith('.onnx')).map((s) => s.split('/').pop());
  assert.equal(new Set(models.filter(name=>!name.includes('PP-OCR'))).size, 3);
  const paper=await readFile(join(pkg, 'examples/real-paper/paper-receipt.jpg'));
  const receipt=await page.evaluate(data=>window.shop.receipt(data),[...paper]);
  assert.deepEqual(receipt.map(([key,value])=>[key.toLowerCase(),value]).sort(),[['cash','50,000'],['change','4,500'],['total','45,500']]);
  assert.ok(requests.some(path=>path.endsWith('/PP-OCRv5_mobile_det.onnx')));
  assert.ok(requests.some((s) => s.endsWith('.wasm')));
  assert.deepEqual(violations, []);
  assert.ok(!requests.some((p) => p.includes('/src/') || p.includes('/node_modules/')));
  const report = {
    package:manifest.name,version:manifest.version,entry:manifest.exports['./browser'].import,
    tarballBytes:(await stat(archive)).size,tarballSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),
    browser:browser.version(), workerOutput: process.env.CUEVERIS_PACKED_ES_WORKERS ? 'es' : 'Vite default',
    native, receipt, mixedPdf:{pages:mixed.pages,nativeBlocks:mixed.blocks.filter((b)=>b.method==='native').length,
      ocrBlocks:mixed.blocks.filter((b)=>b.method==='ocr').length,warnings:mixed.warnings},
    figure: {backend:fig.backend,proposal:fig.proposals[0].quote,elapsedMs:Math.round(fig.elapsedMs)},
    weights:models, violations, assets:(await readdir(join(output,'assets'))).length,
    runtime:requests.filter((p) => p.includes('/runtime-') && /\.(?:wasm|m?js)$/.test(p)),
  };
  console.log(JSON.stringify(report,null,2));
  if (process.env.CUEVERIS_PACKED_METRICS) await writeFile(process.env.CUEVERIS_PACKED_METRICS,JSON.stringify(report,null,2)+'\n');
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  if (!process.env.CUEVERIS_PACKED_KEEP) await rm(work,{recursive:true,force:true});
  else console.log('Retained test project in ' + work);
}
