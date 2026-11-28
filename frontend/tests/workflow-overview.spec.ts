import { expect, test, type Locator, type Page } from '@playwright/test';

const filmURL = /\/workflow-overview(?:-small)?(?:-[\w-]+)?\.mp4(?:\?|$)/;
const labels = ['Documents', 'Extractor', 'Video AI', 'Live guidance', 'Report'];
const ids = ['documents', 'extractor', 'video-ai', 'guidance', 'report'];

async function visit(page: Page, width: number, height: number, reduced: boolean) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await page.goto('./');
  return page.getByRole('region', { name: 'From documents to live guidance.' });
}

async function inspectPixels(player: Locator) {
  return player.evaluate((v: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 55;
    canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  });
}

test('the general film plays once through every chapter, shows moving video, opens the report and replays', async ({
  page,
}) => {
  const errors: string[] = [],
    writes: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) writes.push(req.url());
  });
  const hero = await visit(page, 1440, 900, false);
  const player = hero.locator('video');
  await expect(hero.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(player).toHaveJSProperty('videoWidth', 960);
  await expect(hero.getByRole('button', { name: 'Pause film' })).toBeVisible();
  for (const [i, id] of ids.entries()) {
    await expect(hero).toHaveAttribute('data-chapter', id, { timeout: 12_000 });
    await expect(hero.getByRole('button', { name: labels[i], exact: true })).toHaveAttribute(
      'aria-current',
      'step',
    );
    if (id === 'guidance') {
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(14.4);
      const first = await inspectPixels(player);
      await expect.poll(() => inspectPixels(player)).not.toBe(first);
    }
  }
  await expect(hero.getByRole('button', { name: 'Replay film' })).toBeVisible({ timeout: 12_000 });
  await expect(player).toHaveJSProperty('ended', true);
  await expect(hero.locator('img')).toHaveJSProperty('naturalWidth', 960);
  await hero.getByRole('button', { name: 'Open report preview' }).click();
  const report = page.getByRole('dialog', { name: 'Session report' });
  for (const name of ['Stage timeline', 'Source evidence', 'Reviewer notes'])
    await expect(report.getByRole('heading', { name })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hero.getByRole('button', { name: 'Open report preview' })).toBeFocused();
  await hero.getByRole('button', { name: 'Replay film' }).click();
  await expect(hero).toHaveAttribute('data-chapter', 'documents');
  await expect(hero.getByRole('button', { name: 'Pause film' })).toBeVisible();
  expect(
    writes.filter((s) => /\/api\/(guidance\/analyze|video\/upload|video-summary\/jobs)/.test(s)),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test('reduced motion opens five responsive chapter stills with keyboard controls and no film download', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (filmURL.test(r.url())) requests.push(r.url());
  });
  const hero = await visit(page, 375, 812, true);
  await hero.getByRole('button', { name: 'Documents', exact: true }).focus();
  for (const [i, id] of ids.entries()) {
    if (i) await page.keyboard.press('ArrowRight');
    await expect(hero).toHaveAttribute('data-chapter', id);
    await expect(hero.getByRole('button', { name: labels[i], exact: true })).toBeFocused();
    const still = hero.locator('picture img');
    await still.evaluate((im: HTMLImageElement) => im.decode());
    expect(await still.evaluate((im: HTMLImageElement) => im.currentSrc)).toMatch(
      new RegExp(id + '-small'),
    );
    await expect(still).toHaveJSProperty('naturalWidth', 480);
  }
  await page.keyboard.press('Home');
  await expect(hero).toHaveAttribute('data-chapter', 'documents');
  await expect(hero.locator('video')).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await hero.getByRole('button', { name: 'Play film' }).click();
  await expect(hero.locator('video')).toHaveJSProperty('videoWidth', 600);
  await expect(hero.getByRole('button', { name: 'Pause film' })).toBeVisible();
  expect(requests.every((s) => s.includes('workflow-overview-small'))).toBe(true);
});

test('a missing film leaves every chapter and the report available and can be retried', async ({
  page,
}) => {
  await page.context().route(filmURL, (r) => r.fulfill({ status: 404, body: '' }));
  const hero = await visit(page, 768, 1024, false);
  await expect(hero.getByRole('button', { name: 'Retry film' })).toBeVisible();
  await hero.getByRole('button', { name: 'Report', exact: true }).click();
  await hero.getByRole('button', { name: 'Open report preview' }).click();
  await expect(page.getByRole('dialog', { name: 'Session report' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.context().unroute(filmURL);
  await hero.getByRole('button', { name: 'Video AI', exact: true }).click();
  await hero.getByRole('button', { name: 'Retry film' }).click();
  await expect(hero.getByRole('button', { name: 'Pause film' })).toBeVisible();
  await expect
    .poll(() => hero.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(9.1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(hero.locator('video')).toHaveCount(0);
  await expect(hero.getByRole('button', { name: 'Play film' })).toBeVisible();
});

test('offscreen playback pauses and respects a keyboard pause on return', async ({ page }) => {
  const hero = await visit(page, 1280, 800, false);
  const player = hero.locator('video');
  await expect(hero.getByRole('button', { name: 'Pause film' })).toBeVisible();
  const away = () =>
    page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
  const back = () => page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await away();
  await expect(player).toHaveJSProperty('paused', true);
  await back();
  await expect(player).toHaveJSProperty('paused', false);
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(1);
  await hero.getByRole('button', { name: 'Pause film' }).focus();
  await page.keyboard.press('Enter');
  await expect(player).toHaveJSProperty('paused', true);
  await expect(player).toHaveJSProperty('seeking', false);
  const time = await player.evaluate((v: HTMLVideoElement) => v.currentTime);
  await away();
  await expect(hero).not.toBeInViewport();
  await back();
  await expect(hero.getByRole('button', { name: 'Play film' })).toBeInViewport();
  await expect(player).toHaveJSProperty('paused', true);
  // WebKit settles its media clock on a decoded frame boundary after pausing.
  const settled = await player.evaluate((v: HTMLVideoElement) => v.currentTime);
  expect(Math.abs(settled - time)).toBeLessThanOrEqual(2 / 24);
});

test('denied autoplay leaves an explicit play action and a directly opened section does not fetch the film', async ({
  page,
}) => {
  const films: string[] = [];
  page.on('request', (r) => {
    if (filmURL.test(r.url())) films.push(r.url());
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./#session-setup');
  await expect(page.locator('#session-setup')).toBeInViewport();
  expect(films).toEqual([]);
  await page.addInitScript(() => {
    const native = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.closest('.workflow-screen') && !document.documentElement.dataset.filmGesture) {
        return Promise.reject(new DOMException('User gesture required', 'NotAllowedError'));
      }
      return native.call(this);
    };
    addEventListener(
      'click',
      () => {
        document.documentElement.dataset.filmGesture = 'true';
      },
      { once: true, capture: true },
    );
  });
  await page.goto('./');
  const hero = page.locator('.workflow-hero');
  await expect(hero.locator('video')).toHaveCount(1);
  await expect(hero.getByRole('button', { name: 'Play film' })).toBeVisible();
  await hero.getByRole('button', { name: 'Play film' }).click();
  await expect(hero.getByRole('button', { name: 'Pause film' })).toBeVisible();
});
