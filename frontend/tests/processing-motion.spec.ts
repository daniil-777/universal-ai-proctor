import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

const movie = /\/(document-scan|stage-analysis)(-[\w-]+)?\.mp4(?:\?|$)/;

// Hold the real language download so even a fast browser can inspect an in-flight job.
// Releasing the response runs the original OCR worker and decision engine.
async function holdRecognition(page: Page) {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.context().route('**/document-readers/languages/eng.traineddata.gz', async (route) => {
    await waiting;
    await route.continue().catch(() => {});
  });
  return release;
}

async function auditFilm(page: Page, film: Locator, info: TestInfo) {
  const axe = process.env.CUEVERIS_MOTION_AXE;
  if (!axe) return;
  await page.addScriptTag({ path: axe });
  const result = await film.evaluate(async (element) => {
    const engine = (
      window as unknown as {
        axe: { run: (element: Element, options: unknown) => Promise<{ violations: { id: string }[] }> };
      }
    ).axe;
    return (
      await engine.run(element, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      })
    ).violations.map((finding) => finding.id);
  });
  await info.attach('animation-accessibility', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result).toEqual([]);
}

async function decodedFrame(film: Locator) {
  return film.locator('video').evaluate((video) => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return '';
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 52;
    const context = canvas.getContext('2d')!;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  });
}

async function expectAnimation(film: Locator) {
  const player = film.locator('video');
  await film.scrollIntoViewIfNeeded();
  await expect(player).toHaveJSProperty('videoWidth', 512, { timeout: 20000 });
  await expect(player).toHaveJSProperty('muted', true);
  await expect(player).toHaveJSProperty('loop', true);
  await expect.poll(() => player.evaluate((v) => v.currentTime)).toBeGreaterThan(0.15);
  const first = await decodedFrame(film);
  expect(first.length).toBeGreaterThan(100);
  await expect.poll(() => decodedFrame(film)).not.toBe(first);
}

test('the surgical import plays and pauses a real scan film, then immediately shows the six read stages', async ({
  page,
}, info) => {
  const fetched: string[] = [];
  page.on('request', (r) => {
    if (movie.test(r.url())) fetched.push(r.url());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./#surgical-case');
  const section = page.locator('#surgical-case');
  const receipt = section.locator('.doc-audit');
  expect(fetched).toEqual([]);
  const resume = await holdRecognition(page);
  try {
    await section.getByRole('button', { name: 'Process example' }).click();
    const film = receipt.locator('[data-film="document"]');
    await expect(film).toContainText('Recognizing page text', { timeout: 60000 });
    await expectAnimation(film);
    await auditFilm(page, film, info);
    const pause = film.getByRole('button', { name: 'Pause processing animation' });
    await pause.focus();
    await page.keyboard.press('Enter');
    await expect(film.locator('video')).toHaveJSProperty('paused', true);
    const at = await film.locator('video').evaluate((v) => v.currentTime);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    expect(await film.locator('video').evaluate((v) => v.currentTime)).toBe(at);
    await film.getByRole('button', { name: 'Play processing animation' }).click();
    await expect(film.locator('video')).toHaveJSProperty('paused', false);
    await page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
    await expect(film.locator('video')).toHaveCount(0);
    await expectAnimation(film);
    await receipt.screenshot({ path: info.outputPath('document-processing.png') });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(film.locator('video')).toHaveCount(0);
    await expect(film.locator('img')).toBeVisible();
  } finally {
    resume();
  }
  await expect(
    receipt.getByRole('list', { name: 'Extracted stage titles' }).getByRole('listitem'),
  ).toHaveCount(6, { timeout: 60000 });
  await expect(receipt.locator('.processing-film')).toHaveCount(0);
});

test('a phone with reduced motion reads the file status using only the poster and cancels the job', async ({
  page,
}, info) => {
  const fetched: string[] = [];
  page.on('request', (r) => {
    if (movie.test(r.url())) fetched.push(r.url());
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./#surgical-case');
  const section = page.locator('#surgical-case');
  const resume = await holdRecognition(page);
  try {
    await section.getByRole('button', { name: 'Process example' }).click();
    const film = section.locator('.doc-audit [data-film="document"]');
    await expect(film).toContainText(
      /(operative-teaching-brief\.pdf|theatre-observation-scan\.jpg) · File [12] of 3/,
      { timeout: 60000 },
    );
    await expect(film).toContainText('Recognizing page text');
    await expect(film.locator('video')).toHaveCount(0);
    await expect(film.locator('img')).toHaveJSProperty('naturalWidth', 512);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await auditFilm(page, film, info);
    await film.screenshot({ path: info.outputPath('motion-phone.png') });
    await film.getByRole('button', { name: 'Cancel reading' }).click();
    await expect(section.locator('.doc-audit')).toHaveAttribute('data-outcome', 'canceled');
    await expect(section.locator('.processing-film')).toHaveCount(0);
    expect(fetched).toEqual([]);
  } finally {
    resume();
  }
});

test('the frame checker plays its stage film beside a paused source, then shows the real OCR match', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 768, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./');
  await page.getByRole('button', { name: 'Try packing example' }).click();
  const guide = page.locator('.doc-video');
  const source = guide.locator(':scope > video');
  await expect(source).toHaveJSProperty('paused', true);
  const resume = await holdRecognition(page);
  try {
    await guide.getByRole('button', { name: 'Check current frame' }).click();
    const film = guide.locator('[data-film="stages"]');
    await expect(film).toContainText('Reading visible frame text');
    await expect(film).toContainText('Frame at 00:00 · 2 guide stages');
    await expectAnimation(film);
    await expect(source).toHaveJSProperty('paused', true);
    await expect(source).toHaveJSProperty('currentTime', 0);
    await auditFilm(page, film, info);
    await film.screenshot({ path: info.outputPath('stage-calculation.png') });
  } finally {
    resume();
  }
  await expect(page.getByRole('region', { name: 'Suggested stage' })).toContainText('Scan blue barcode', {
    timeout: 60000,
  });
  await expect(guide.locator('.processing-film')).toHaveCount(0);
});

test('an unavailable stage film leaves the poster, cancellation and the next frame check working', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./');
  await page.getByRole('button', { name: 'Try packing example' }).click();
  const guide = page.locator('.doc-video');
  const failedMedia = page.waitForResponse(
    (response) => /stage-analysis.*\.mp4/.test(response.url()) && response.status() === 404,
  );
  await page.context().route('**/stage-analysis*.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  const resume = await holdRecognition(page);
  try {
    await guide.getByRole('button', { name: 'Check current frame' }).click();
    const film = guide.locator('[data-film="stages"]');
    await expect(film).toContainText('Reading visible frame text');
    await film.scrollIntoViewIfNeeded();
    await failedMedia;
    await expect(film.locator('img')).toBeVisible();
    await expect(film.locator('video')).toHaveCount(0);
    await film.getByRole('button', { name: 'Cancel check' }).click();
    await expect(guide.locator('.processing-film')).toHaveCount(0);
    await expect(guide.getByRole('status')).toContainText('Frame check canceled');
  } finally {
    resume();
  }
  await guide.getByRole('button', { name: 'Check current frame' }).click();
  await expect(page.getByRole('region', { name: 'Suggested stage' })).toContainText('Scan blue barcode', {
    timeout: 60000,
  });
});
