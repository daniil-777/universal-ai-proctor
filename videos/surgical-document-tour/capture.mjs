/** Record real application views and pointer motion. Run against a built release with the readers staged. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium } from '../../packages/document-intelligence/node_modules/playwright-core/index.mjs';

const work = process.argv[2],
  origin = process.argv[3] || 'http://127.0.0.1:4243';
if (!work) throw new Error('Pass an output directory for the recording.');
await mkdir(path.join(work, 'copies'), { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({
  viewport: { width: 1280, height: 750 },
  deviceScaleFactor: 1,
  colorScheme: 'light',
  reducedMotion: 'reduce',
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
page.setDefaultTimeout(18000);
const region = page.locator('#surgical-case');
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
async function center(locator, block = 'center') {
  await locator.evaluate((node, block) => node.scrollIntoView({ block, behavior: 'smooth' }), block);
  await wait(480);
}
let position = { x: 950, y: 570 };
async function point(locator) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  if (!b) throw new Error('Missing target ' + locator);
  const next = { x: b.x + b.width * 0.54, y: b.y + b.height * 0.54 };
  for (let k = 1; k <= 10; k++) {
    const f = k / 10;
    await page.mouse.move(position.x + (next.x - position.x) * f, position.y + (next.y - position.y) * f);
    await wait(32);
  }
  position = next;
  await wait(180);
}
async function click(locator) {
  await point(locator);
  await locator.click();
  await wait(320);
}
async function chapter(index, action) {
  console.info('Recording chapter', index);
  const ff = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-y',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-framerate',
      '8',
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libx264',
      '-threads',
      '2',
      '-preset',
      'ultrafast',
      '-crf',
      '17',
      '-pix_fmt',
      'yuv420p',
      path.join(work, 'capture-' + index + '.mp4'),
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  );
  const finished = once(ff, 'exit');
  let recording = true;
  const feed = (async () => {
    do {
      const start = performance.now();
      const bytes = await page.screenshot({ type: 'jpeg', quality: 90, timeout: 15000 });
      if (!ff.stdin.write(bytes)) await once(ff.stdin, 'drain');
      await wait(Math.max(5, 125 - (performance.now() - start)));
    } while (recording);
  })();
  try {
    await wait(440);
    await action();
    await wait(950);
  } finally {
    recording = false;
    await feed;
    ff.stdin.end();
    const [code] = await finished;
    if (code) throw new Error('FFmpeg exited ' + code);
  }
}
const sources = page.locator('.doc-sources');
const source = (name) => sources.getByRole('button', { name: new RegExp('^' + name.replaceAll('.', '\\.')) });
const files = [];
try {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const cursor = document.createElement('div');
      cursor.style.cssText =
        'width:25px;height:25px;border:2px solid #3859ba;border-radius:50%;background:#afc1ff55;box-shadow:0 0 0 2px #ffffffd9;pointer-events:none;position:fixed;z-index:2147483647;transform:translate(-50%,-50%);left:-60px;top:-60px';
      document.body.appendChild(cursor);
      addEventListener('mousemove', (e) => {
        cursor.style.left = e.clientX + 'px';
        cursor.style.top = e.clientY + 'px';
      });
      addEventListener('mousedown', () =>
        cursor.animate(
          [
            { transform: 'translate(-50%,-50%) scale(.7)' },
            { transform: 'translate(-50%,-50%) scale(1.7)', opacity: 0.4 },
            { transform: 'translate(-50%,-50%) scale(1)' },
          ],
          { duration: 380 },
        ),
      );
    });
  });
  await page.goto(origin + '/#surgical-case');
  await region.waitFor();
  await center(region, 'start');
  await page.evaluate(() => document.fonts.ready);
  await chapter(1, async () => {
    for (const a of await region.locator('.surgical-files a').all()) {
      const next = page.waitForEvent('download');
      await click(a);
      const download = await next,
        file = path.join(work, 'copies', download.suggestedFilename());
      await download.saveAs(file);
      files.push(file);
      await wait(280);
    }
  });
  await chapter(2, async () => {
    await click(button('Process example', region));
    const receipt = region.locator('.doc-audit');
    await receipt.waitFor();
    await center(receipt, 'start');
    await receipt.locator('[data-phase="ready"][data-state="done"]').waitFor({ timeout: 120000 });
    await click(receipt.getByText('Processing details', { exact: true }));
    await wait(900);
  });
  await chapter(3, async () => {
    await center(region.locator('.doc-receipt-stages'));
    await wait(1150);
    await click(button('Review extracted stages', region));
    await page.getByRole('heading', { name: 'Document guide' }).waitFor();
    await center(page.locator('.doc-heading'), 'start');
    await wait(550);
    const show = button('Show all stages');
    if (await show.isVisible()) await click(show);
    await center(page.locator('.doc-stage-list'));
  });
  await chapter(4, async () => {
    await click(page.locator('.doc-stage-list button').filter({ hasText: 'Cystic duct and artery control' }));
    await center(page.locator('.doc-stage-body'));
    const connections = page.locator('.doc-relations');
    if ((await connections.getAttribute('open')) === null) await click(connections.locator('summary'));
    await wait(650);
    const evidence = page.locator('.doc-evidence');
    if ((await evidence.getAttribute('open')) === null) await click(evidence.locator('summary'));
    await click(evidence.locator('.doc-citation').filter({ hasText: 'Prerequisites' }).first());
    await page.getByRole('img', { name: /Original page 2/ }).waitFor();
    await center(page.getByRole('img', { name: /Original page 2/ }));
    await wait(550);
  });
  await chapter(5, async () => {
    await page.keyboard.press('Escape');
    await center(sources);
    await click(source('theatre-observation-scan.jpg'));
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('img', { name: /Original page/ }).waitFor();
    await wait(700);
    const fields = dialog.locator('.doc-field-review').first();
    await click(fields.locator('summary'));
    await center(fields);
    await click(button('Pending', fields));
    await wait(450);
  });
  await chapter(6, async () => {
    await page.keyboard.press('Escape');
    await click(source('specimen-handover.pdf'));
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('img', { name: /Original page/ }).waitFor();
    await wait(450);
    const fields = dialog.locator('.doc-field-review').first();
    await click(fields.locator('summary'));
    await center(fields);
    await wait(650);
    await point(button('Gallbladder', fields));
    await point(button('Reconciled', fields));
    await wait(550);
  });
  // A fresh session proves that the downloaded files go through the ordinary file picker.
  await page.reload();
  await region.waitFor();
  await center(region, 'start');
  await chapter(7, async () => {
    await point(region.locator('.surgical-files a').first());
    const chooser = page.waitForEvent('filechooser');
    await click(button('Upload documents', region));
    await (await chooser).setFiles(files);
    const receipt = region.locator('.doc-audit');
    await receipt.waitFor();
    await center(receipt, 'start');
    await receipt.locator('[data-phase="ready"][data-state="done"]').waitFor({ timeout: 120000 });
    await wait(600);
  });
  await chapter(8, async () => {
    await click(button('Review extracted stages', region));
    await center(page.locator('.doc-heading'), 'start');
    const download = page.waitForEvent('download');
    await click(button('Export guide'));
    const guide = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    if (guide.graph.stages.length !== 6 || guide.sources.length !== 3)
      throw new Error('Unexpected recorded guide.');
    await writeFile(path.join(work, 'recorded-guide.json'), JSON.stringify(guide, null, 2));
    const show = button('Show all stages');
    if (await show.isVisible()) await click(show);
    await center(page.locator('.doc-stage-list'));
    await wait(800);
  });
} catch (error) {
  await page.screenshot({ path: path.join(work, 'capture-error.png') });
  console.error(
    await page
      .locator('main')
      .innerText()
      .then((t) => t.slice(-1000))
      .catch(() => ''),
  );
  throw error;
} finally {
  await browser.close();
}
