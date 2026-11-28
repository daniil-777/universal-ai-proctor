import { test, expect, chromium, type Browser, type Page, type TestInfo } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createServer, request } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { DocumentGuide } from '@cueveris/document-intelligence';

interface CameraTestWindow extends Window {
  cameraAudit: { tracks: MediaStreamTrack[]; requests: MediaStreamConstraints[] };
  grantCamera?: () => void;
  lateTrack?: MediaStreamTrack;
}

const stationCard = fileURLToPath(
  new URL('../../packages/document-intelligence/examples/label-station/station-card.png', import.meta.url),
);
const workInstruction = (name: string, text: string) => ({
  name,
  mimeType: 'text/markdown',
  buffer: Buffer.from(text),
});

async function offlineApp(page: Page, localAlias?: string) {
  const external: string[] = [],
    writes: string[] = [],
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol)) {
      if (!['localhost', '127.0.0.1', localAlias].includes(url.hostname)) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.pathname.startsWith('/api/')) {
        if (route.request().method() !== 'GET') writes.push(route.request().method() + ' ' + url.pathname);
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: '{"error":"Disconnected test service"}',
        });
      }
    }
    return route.continue();
  });
  await page.goto('/');
  return { external, writes, errors };
}

/** Chrome's native fake camera reads a looping Y4M file. Use the browser's own fonts to draw two distinct cards. */
async function makeVirtualCamera(browser: Browser, testInfo: TestInfo) {
  const artwork = await browser.newPage();
  const width = 960,
    height = 540;
  try {
    const frames = await artwork.evaluate(
      ({ width, height }) => {
        return ['Scan blue barcode', 'Attach green label'].map((stage, index) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, width, height);
          ctx.fillStyle = index ? '#ddd' : '#222';
          ctx.fillRect(4, 4, 30, 30);
          ctx.fillStyle = '#111';
          ctx.font = 'bold 48px Arial';
          ctx.fillText('Stage: ' + stage, 70, 190);
          ctx.font = '32px Arial';
          ctx.fillText(index ? 'Tool: Label roll' : 'Tool: Barcode scanner', 70, 265);
          const rgba = ctx.getImageData(0, 0, width, height).data;
          const y = new Uint8Array(width * height);
          for (let pixel = 0; pixel < y.length; pixel++)
            y[pixel] = 16 + Math.round((rgba[pixel * 4] * 219) / 255);
          let value = '';
          for (let start = 0; start < y.length; start += 8192)
            value += String.fromCharCode(...y.subarray(start, start + 8192));
          return btoa(value);
        });
      },
      { width, height },
    );
    const data = [Buffer.from('YUV4MPEG2 W960 H540 F4:1 Ip A1:1 C420jpeg\n')];
    for (const frame of frames) {
      const luma = Buffer.from(frame, 'base64'),
        chroma = Buffer.alloc((width * height) / 2, 128);
      // Two seconds of each card leave time for a real click before the camera advances.
      for (let repeat = 0; repeat < 8; repeat++) data.push(Buffer.from('FRAME\n'), luma, chroma);
    }
    const path = testInfo.outputPath('process-cards.y4m');
    await writeFile(path, Buffer.concat(data));
    return path;
  } finally {
    await artwork.close();
  }
}
async function waitForCard(page: Page, second: boolean) {
  await page.waitForFunction(
    (second) => {
      const video = document.querySelector<HTMLVideoElement>('video[aria-label="Document camera view"]');
      if (!video?.videoWidth || video.readyState < 2) return false;
      const context = document.createElement('canvas').getContext('2d')!;
      context.drawImage(video, 0, 0, 960, 540);
      const marker = context.getImageData(16, 16, 1, 1).data[0];
      return second ? marker > 150 : marker < 95;
    },
    second,
    { timeout: 15_000 },
  );
}

test('Chrome camera captures two process cards, retakes, releases tracks and builds a cited stage guide', async ({
  browser,
  baseURL,
}, info) => {
  test.setTimeout(120_000);
  const fixture = await makeVirtualCamera(browser, info);
  const captureBrowser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-video-capture=' + fixture,
    ],
  });
  try {
    const page = await captureBrowser.newPage({
      baseURL,
      viewport: { width: 1440, height: 900 },
      permissions: ['camera'],
    });
    // Observe native acquisition and release. The browser still uses getUserMedia and its camera decoder.
    await page.addInitScript(() => {
      const tracks: MediaStreamTrack[] = [];
      const requests: MediaStreamConstraints[] = [];
      (window as CameraTestWindow).cameraAudit = { tracks, requests };
      const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        requests.push(constraints!);
        const stream = await native(constraints);
        tracks.push(...stream.getTracks());
        return stream;
      };
    });
    const traffic = await offlineApp(page);
    await page.getByRole('button', { name: 'Scan pages' }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan document pages' });
    const capture = dialog.getByRole('button', { name: 'Take photo' });
    await expect(capture).toBeEnabled();
    await waitForCard(page, false);
    await capture.click();
    await expect(dialog.getByRole('img', { name: /Preview of Scan/ })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as CameraTestWindow).cameraAudit.tracks.every((track: MediaStreamTrack) => track.readyState === 'ended'),
        ),
      )
      .toBe(true);
    await dialog.getByRole('button', { name: 'Retake' }).click();
    await expect(capture).toBeEnabled();
    await waitForCard(page, false);
    await capture.click();
    await dialog.getByRole('button', { name: 'Keep and scan next' }).click();
    await expect(dialog.getByRole('list', { name: 'Kept pages' })).toContainText('Page 1');
    await expect(capture).toBeEnabled();
    await waitForCard(page, true);
    await capture.click();
    await expect(dialog.getByText('Review page 2')).toBeVisible();
    await page.screenshot({ path: info.outputPath('capture-review-desktop.png'), animations: 'disabled' });
    const start = await page.evaluate(() => performance.now());
    await dialog.getByRole('button', { name: 'Read 2 pages' }).click();
    const audit = page.getByRole('region', { name: 'Document processing history' });
    await expect(audit).toHaveAttribute('data-outcome', 'complete', { timeout: 65_000 });
    const elapsed = Math.round((await page.evaluate(() => performance.now())) - start);
    for (const phase of ['reading', 'recognizing', 'extracted', 'structuring', 'ready'])
      await expect(audit.locator('[data-phase="' + phase + '"]')).toHaveAttribute('data-state', 'done');
    await expect(
      audit.getByRole('list', { name: 'Extracted stage titles' }).getByRole('listitem'),
    ).toContainText(['Scan blue barcode', 'Attach green label']);
    await audit.getByText('Processing details', { exact: true }).click();
    await audit.screenshot({ path: info.outputPath('camera-import-audit.png'), animations: 'disabled' });
    await expect(audit).toContainText(/page 1\.jpg/i);
    await expect(audit).toContainText(/page 2\.jpg/i);
    const acquired = await page.evaluate(() => {
      const { tracks, requests } = (window as CameraTestWindow).cameraAudit;
      return {
        ended: tracks.every((track: MediaStreamTrack) => track.readyState === 'ended'),
        count: requests.length,
        environment: requests.every(
          (c: MediaStreamConstraints) =>
            c.audio === false && (c.video as MediaTrackConstraints).facingMode?.['ideal'] === 'environment',
        ),
      };
    });
    expect(acquired).toMatchObject({ ended: true, count: 3, environment: true });
    await page.getByRole('button', { name: 'Review document guide' }).click();
    const outline = page.getByRole('list', { name: 'Stage outline' });
    await expect(outline.getByRole('listitem')).toContainText(['Scan blue barcode', 'Attach green label']);
    await page.screenshot({
      path: info.outputPath('captured-stage-guide.png'),
      fullPage: true,
      animations: 'disabled',
    });
    const reviewed = page.getByRole('button', { name: 'I reviewed the source evidence' });
    if (await reviewed.isVisible()) await reviewed.click();
    await page.getByRole('button', { name: 'Confirm stage manually' }).click();
    await expect(page.getByRole('progressbar', { name: 'Manually confirmed stages' })).toHaveJSProperty(
      'value',
      1,
    );
    // A guidance camera belongs to the video session. Scanning must not reacquire or stop it.
    await page.getByRole('button', { name: 'Use camera', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible();
    await page.getByRole('button', { name: 'Scan pages' }).click();
    await expect(dialog).toContainText('The guidance camera is in use');
    await expect(dialog.getByLabel('Choose a document photo')).not.toHaveAttribute('capture', /.+/);
    await page.keyboard.press('Escape');
    expect(
      await page.evaluate(
        () =>
          (window as CameraTestWindow).cameraAudit.tracks.filter((track: MediaStreamTrack) => track.readyState === 'live')
            .length,
      ),
    ).toBe(1);
    await page.getByRole('button', { name: 'Stop camera' }).click();
    expect(traffic).toEqual({ external: [], writes: [], errors: [] });
    console.log('Camera OCR receipt:', elapsed, 'ms for 2 pages;', await captureBrowser.version());
    await info.attach('camera-metrics', {
      body: JSON.stringify({
        elapsedMs: elapsed,
        pages: 2,
        stages: 2,
        acquisitions: acquired.count,
        chrome: await captureBrowser.version(),
        ...traffic,
      }),
      contentType: 'application/json',
    });
  } finally {
    await captureBrowser.close();
  }
});

test('phone camera denial offers a device picker, reduced motion, keyboard dismissal and a persistent receipt', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Fixture denial', 'NotAllowedError');
    };
  });
  const traffic = await offlineApp(page);
  const trigger = page.getByRole('button', { name: 'Scan pages' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Scan document pages' });
  await expect(dialog).toContainText('Camera access was denied');
  await expect(dialog.getByRole('button', { name: 'Use device photo picker' })).toBeEnabled();
  await expect(dialog.getByLabel('Choose a document photo')).toHaveAttribute('capture', 'environment');
  await expect(dialog).toHaveCSS('animation-name', 'none');
  await expect(dialog.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByLabel('Choose a document photo').setInputFiles(stationCard);
  await expect(dialog.getByRole('img', { name: /Preview of station-card.png/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Read 1 page' }).click();
  const audit = page.getByRole('region', { name: 'Document processing history' });
  await expect(audit).toHaveAttribute('data-outcome', 'complete', { timeout: 60_000 });
  await expect(audit.getByRole('list', { name: 'Extracted stage titles' })).toContainText(
    'Scan blue barcode',
  );
  await expect(audit).toHaveCSS('animation-name', 'none');
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await audit.screenshot({ path: info.outputPath('phone-import-receipt.png'), animations: 'disabled' });
  expect(traffic).toEqual({ external: [], writes: [], errors: [] });
});

test('closing while permission is pending releases a later stream and keeps focus on the trigger', async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      new Promise((resolve) => {
        (window as CameraTestWindow).grantCamera = () => {
          const canvas = document.createElement('canvas');
          const stream = canvas.captureStream();
          (window as CameraTestWindow).lateTrack = stream.getVideoTracks()[0];
          resolve(stream);
        };
      });
  });
  await offlineApp(page);
  const trigger = page.getByRole('button', { name: 'Scan pages' });
  await trigger.click();
  await page.waitForFunction(() => !!(window as CameraTestWindow).grantCamera);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.evaluate(() => (window as CameraTestWindow).grantCamera!());
  await expect.poll(() => page.evaluate(() => (window as CameraTestWindow).lateTrack?.readyState)).toBe('ended');
  await expect(page.getByRole('region', { name: 'Document processing history' })).toHaveCount(0);
});

test('real uploads retain the prior guide after cancellation and distinguish partial, empty and native-only results', async ({
  page,
}) => {
  const traffic = await offlineApp(page);
  const input = page.getByTestId('local-document-input');
  const audit = page.getByRole('region', { name: 'Document processing history' });
  await input.setInputFiles(workInstruction('receive.md', '1. Inspect the carton'));
  await expect(audit).toHaveAttribute('data-outcome', 'complete');
  await expect(audit.locator('[data-phase="recognizing"]')).toHaveCount(0);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Hold real local OCR assets so a cancellation is deterministic even on a fast CPU.
  await page.context().route('**/document-readers/**', async (route) => {
    await gate;
    await route.continue().catch(() => undefined);
  });
  try {
    await input.setInputFiles(stationCard);
    await audit.getByRole('button', { name: 'Cancel reading' }).click();
    await expect(audit).toHaveAttribute('data-outcome', 'canceled');
    await expect(audit.getByRole('list', { name: 'Extracted stage titles' })).toHaveCount(0);
    await expect(page.getByText(/1 source · 1 stage/)).toBeVisible();
  } finally {
    release();
    await page.context().unroute('**/document-readers/**');
  }
  await input.setInputFiles([
    workInstruction('label.md', '1. Attach the green label'),
    { name: 'damaged.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('bad format') },
  ]);
  await expect(audit).toHaveAttribute('data-outcome', 'partial');
  await expect(audit).toContainText('Inspect the carton');
  await expect(audit).toContainText('Attach the green label');
  await expect(page.getByRole('list', { name: 'Import details' })).toContainText('damaged.bin');
  await input.setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
  await expect(audit).toHaveAttribute('data-outcome', 'failed');
  await expect(audit).toContainText('No files added');
  await expect(page.getByText('2 sources · 2 stages', { exact: true })).toBeVisible();
  expect(traffic).toEqual({ external: [], writes: [], errors: [] });
});

test('plain LAN HTTP photo picker reads a real photo, preserves its SHA-256 identity and adds source-backed corrections', async ({
  baseURL,
}) => {
  test.setTimeout(75_000);
  const upstream = new URL(baseURL!);
  const alias = 'cueveris-capture.test';
  // Give the browser a genuinely insecure origin, while keeping DNS, assets and HTTP on loopback.
  const proxy = createServer((incoming, outgoing) => {
    const target = new URL(incoming.url!, upstream);
    const forward = request(
      target,
      { method: incoming.method, headers: { ...incoming.headers, host: upstream.host } },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    forward.on('error', () => {
      outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.pipe(forward);
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  let browser: Browser | undefined;
  try {
    const port = (proxy.address() as { port: number }).port;
    browser = await chromium.launch({
      channel: 'chrome',
      args: ['--no-proxy-server', '--host-resolver-rules=MAP ' + alias + ' 127.0.0.1'],
    });
    const page = await browser.newPage({
      baseURL: 'http://' + alias + ':' + port,
      viewport: { width: 390, height: 844 },
    });
    const traffic = await offlineApp(page, alias);
    expect(
      await page.evaluate(() => [isSecureContext, !!navigator.mediaDevices?.getUserMedia, !!crypto.subtle]),
    ).toEqual([false, false, false]);
    await page.getByRole('button', { name: 'Scan pages' }).click();
    const capture = page.getByRole('dialog', { name: 'Scan document pages' });
    await expect(capture).toContainText('Live capture needs a secure, camera-capable browser');
    await expect(capture.getByLabel('Choose a document photo')).toHaveAttribute('capture', 'environment');
    await capture.getByLabel('Choose a document photo').setInputFiles(stationCard);
    await capture.getByRole('button', { name: 'Read 1 page' }).click();
    const receipt = page.getByRole('region', { name: 'Document processing history' });
    await expect(receipt).toHaveAttribute('data-outcome', 'complete', { timeout: 45_000 });
    await expect(receipt.getByRole('list', { name: 'Extracted stage titles' })).toContainText(
      'Scan blue barcode',
    );
    await page.getByRole('button', { name: 'Review document guide' }).click();
    await page.getByRole('button', { name: /station-card.png.*1 page/ }).click();
    const evidence = page.getByRole('dialog');
    await evidence.getByRole('button', { name: 'Add a stage from this page' }).click();
    await evidence.getByLabel('Reviewed source text').fill('Stage: Inspect the printed label');
    await evidence.getByRole('button', { name: 'Save reading' }).click();
    await expect(evidence.getByRole('status')).toContainText('Source updated');
    await page.keyboard.press('Escape');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export guide' }).click();
    const downloaded = await downloading;
    const exported = JSON.parse(await readFile((await downloaded.path())!, 'utf8')) as DocumentGuide;
    expect(exported.sources[0].id).toBe(
      createHash('sha256')
        .update(await readFile(stationCard))
        .digest('hex'),
    );
    expect(
      exported.sources[0].blocks.find((block) => block.method === 'operator')?.id,
    ).toMatch(/^review-[a-f0-9]{32}$/);
    expect(traffic).toEqual({ external: [], writes: [], errors: [] });
  } finally {
    await browser?.close();
    proxy.closeAllConnections();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});

test('stage references can be assigned, removed and cleared, and match an unlabelled video frame within the tab', async ({
  page,
}, info) => {
  test.setTimeout(75_000);
  const traffic = await offlineApp(page);
  await page
    .getByTestId('local-document-input')
    .setInputFiles(workInstruction('stations.md', '1. Inspect the carton\n2. Attach the seal'));
  await page.getByRole('button', { name: 'Review document guide' }).click();
  const media = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d')!;
    const draw = (seal: boolean) => {
      ctx.fillStyle = seal ? '#0a423e' : '#152f57';
      ctx.fillRect(0, 0, 640, 360);
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = seal ? (i % 2 ? '#c3cf33' : '#50b2ac') : i % 2 ? '#e47e4d' : '#a4cde8';
        if (seal) {
          ctx.beginPath();
          ctx.arc(65 + (i % 4) * 163, 87 + Math.floor(i / 4) * 180, 37 + i * 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(i * 78 + 12, 29 + (i % 3) * 24, 40, 265 - (i % 4) * 31);
        }
      }
    };
    draw(false);
    const carton = canvas.toDataURL('image/png').split(',')[1];
    draw(true);
    const seal = canvas.toDataURL('image/png').split(',')[1];
    const stream = canvas.captureStream(8),
      recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const finished = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    for (let i = 0; i < 5; i++) {
      draw(true);
      await new Promise((resolve) => setTimeout(resolve, 125));
    }
    recorder.stop();
    await finished;
    stream.getTracks().forEach((track) => track.stop());
    const bytes = new Uint8Array(await new Blob(parts, { type: 'video/webm' }).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { carton, seal, clip: btoa(binary) };
  });
  const photo = (name: string, base64: string) => ({
    name,
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  });
  const references = page.locator('details.doc-reference-photos');
  const openReferences = async () => {
    if (!(await references.evaluate((node) => (node as HTMLDetailsElement).open)))
      await references.locator('summary').click();
  };
  await openReferences();
  const select = page.getByLabel('Current stage');
  await references
    .getByLabel('Choose a reference photo for Inspect the carton')
    .setInputFiles(photo('carton.png', media.carton));
  await expect(references.getByRole('list')).toContainText('Inspect the carton');
  await select.selectOption({ label: '2. Attach the seal' });
  await references
    .getByLabel('Choose a reference photo for Attach the seal')
    .setInputFiles(photo('seal.png', media.seal));
  await expect(references.getByRole('list').getByRole('listitem')).toHaveCount(2);
  await references.getByRole('button', { name: 'Remove references for Attach the seal' }).click();
  await expect(references.getByRole('list')).not.toContainText('Attach the seal');
  // Verify malformed input leaves the existing descriptor intact.
  await references
    .getByLabel('Choose a reference photo for Attach the seal')
    .setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('invalid image') });
  await expect(references.getByRole('status')).toContainText('Reference could not be added.');
  await expect(references.getByRole('list').getByRole('listitem')).toHaveCount(1);
  await references
    .getByLabel('Choose a reference photo for Attach the seal')
    .setInputFiles(photo('seal.png', media.seal));
  await expect(references.getByRole('list').getByRole('listitem')).toHaveCount(2);
  await page
    .getByLabel('Choose local video file')
    .setInputFiles({
      name: 'unlabelled-station.webm',
      mimeType: 'video/webm',
      buffer: Buffer.from(media.clip, 'base64'),
    });
  await openReferences();
  await expect(references.getByRole('list').getByRole('listitem')).toHaveCount(2);
  await page.getByLabel('Use browser vision when labels are unclear').uncheck();
  await page.getByRole('button', { name: 'Check current frame' }).click();
  const suggestion = page.getByRole('region', { name: 'Suggested stage' });
  await expect(suggestion).toContainText('Attach the seal', { timeout: 30_000 });
  await expect(suggestion).toContainText('Reference photo');
  await page.screenshot({path:info.outputPath('unlabelled-reference-match.png'),fullPage:true,animations:'disabled'});
  // An identical source imported in a second tab has its own empty reference bank.
  const other = await page.context().newPage();
  try {
    await other.goto('/');
    await other.getByTestId('local-document-input').setInputFiles(workInstruction('stations.md', '1. Inspect the carton\n2. Attach the seal'));
    await other.getByRole('button', {name:'Review document guide'}).click();
    const otherReferences = other.locator('details.doc-reference-photos');
    await otherReferences.locator('summary').click();
    await expect(otherReferences.getByRole('button', {name:'Add reference photo'})).toBeVisible();
    await expect(otherReferences.getByRole('list')).toHaveCount(0);
  } finally {
    await other.close();
  }
  await references.getByRole('button', { name: 'Clear all references' }).click();
  await expect(references.getByRole('list')).toHaveCount(0);
  await expect(suggestion).toHaveCount(0);
  await page.getByRole('button', { name: 'Check current frame' }).click();
  await expect(page.getByRole('button', { name: 'Check current frame' })).toBeEnabled();
  await expect(suggestion).toHaveCount(0);
  expect(traffic).toEqual({ external: [], writes: [], errors: [] });
});
