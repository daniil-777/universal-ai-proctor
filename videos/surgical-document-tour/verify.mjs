/** User-facing smoke test for a local preview or the published web app. Writes measured evidence. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  chromium,
  firefox,
  webkit,
} from '../../packages/document-intelligence/node_modules/playwright-core/index.mjs';

const [origin, work, engine = 'chrome'] = process.argv.slice(2);
if (!origin || !work) throw new Error('Usage: node verify.mjs URL OUTPUT [chrome|firefox|webkit]');
await mkdir(work, { recursive: true });
const profiles = { chrome: chromium, firefox, webkit };
const browser = await profiles[engine].launch({
  headless: true,
  ...(engine === 'chrome' ? { channel: 'chrome' } : {}),
  ...(process.env.CUEVERIS_BROWSER_EXECUTABLE
    ? { executablePath: process.env.CUEVERIS_BROWSER_EXECUTABLE }
    : {}),
});
const report = {
  url: origin,
  engine,
  browser: browser.version(),
  checkedAt: new Date().toISOString(),
  layouts: [],
  methods: {},
  assetUrls: {},
};
const errors = [];
try {
  for (const [width, height, theme] of [
    [1440, 900, 'light'],
    [768, 1000, 'light'],
    [375, 812, 'dark'],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      colorScheme: theme,
    });
    try {
      await page.goto(origin.replace(/\/$/, '') + '/#surgical-case', { waitUntil: 'domcontentloaded' });
      const section = page.locator('#surgical-case');
      await section.waitFor();
      if (theme === 'dark' && !(await page.locator('html').evaluate((el) => el.classList.contains('dark'))))
        await page.getByRole('button', { name: 'Toggle dark appearance' }).click();
      await page.waitForFunction(
        (dark) => document.documentElement.classList.contains('dark') === dark,
        theme === 'dark',
      );
      await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await section.locator('.surgical-cover img').evaluate((im) => im.decode());
      const dimensions = await page.evaluate(() => ({
        screen: window.innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      assert.ok(dimensions.document <= width + 1, JSON.stringify(dimensions));
      const layout = { width, height, theme, overflow: dimensions.document - width };
      if (process.env.CUEVERIS_AXE) {
        await page.addScriptTag({ path: process.env.CUEVERIS_AXE });
        const result = await page.evaluate(async () =>
          window.axe.run('#surgical-case', {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          }),
        );
        layout.accessibilityViolations = result.violations.map((v) => ({
          id: v.id,
          nodes: v.nodes.map((n) => ({ target: n.target, details: n.failureSummary })),
        }));
        assert.deepEqual(layout.accessibilityViolations, []);
      }
      await section.screenshot({ path: path.join(work, engine + '-' + width + '.png') });
      report.layouts.push(layout);
      if (width !== 1440) continue;
      const base = new URL(page.url()).origin;
      const traffic = [];
      page.context().on('request', (r) => {
        const u = new URL(r.url());
        if (
          (['http:', 'https:'].includes(u.protocol) && u.origin !== base) ||
          !['GET', 'HEAD'].includes(r.method())
        )
          traffic.push(r.method() + ' ' + u.origin + u.pathname);
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      for (const a of await section.locator('.surgical-files a').all()) {
        report.assetUrls[await a.getAttribute('download')] = await a.evaluate((e) => e.href);
      }
      const trigger = section.getByRole('button', { name: 'Watch the surgical document walkthrough' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      const vid = dialog.locator('video');
      await vid.waitFor();
      await page.waitForFunction(() => document.querySelector('.surgical-player video')?.readyState >= 1);
      report.assetUrls.film = await vid.locator('source').evaluate((e) => e.src);
      report.assetUrls.captions = await vid.locator('track').evaluate((e) => e.src);
      report.assetUrls.transcript = await dialog
        .getByRole('link', { name: 'Download transcript' })
        .evaluate((e) => e.href);
      report.durationSeconds = await vid.evaluate((v) => v.duration);
      assert.ok(report.durationSeconds > 106 && report.durationSeconds < 109);
      await vid.evaluate(async (v) => {
        v.muted = true;
        await v.play();
      });
      const selector = dialog.getByRole('combobox', { name: 'Chapter', exact: true });
      assert.equal(await selector.locator('option').count(), 9);
      await selector.selectOption('5');
      await page.waitForFunction(() => document.querySelector('.surgical-player video')?.currentTime > 61.6);
      const toggle = dialog.getByRole('button', { name: 'English captions' });
      if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
      await toggle.click();
      await page.waitForFunction(
        () => document.querySelector('.surgical-player track')?.track.cues?.length > 20,
      );
      report.captionCues = await vid.locator('track').evaluate((track) => track.track.cues.length);
      const range = await page.request.get(report.assetUrls.film, { headers: { Range: 'bytes=0-1023' } });
      report.rangeStatus = range.status();
      assert.equal(range.status(), 206);
      await page.keyboard.press('Escape');
      assert.ok(await trigger.evaluate((el) => el === document.activeElement));
      const start = performance.now();
      await section.getByRole('button', { name: 'Process example' }).click();
      await section.getByRole('button', { name: 'Review extracted stages' }).waitFor({ timeout: 120000 });
      report.importSeconds = Number(((performance.now() - start) / 1000).toFixed(2));
      await section.getByText('Processing details', { exact: true }).click();
      await section
        .locator('.surgical-receipt')
        .screenshot({ path: path.join(work, engine + '-receipt.png') });
      await section.getByRole('button', { name: 'Open case guide' }).click();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export guide' }).click();
      const data = JSON.parse(await readFile(await (await download).path(), 'utf8'));
      report.sources = data.sources.map((s) => ({
        name: s.name,
        pages: s.pages,
        blocks: s.blocks.length,
        sha256: s.id,
      }));
      report.stages = data.graph.stages.map((s) => s.title);
      report.prerequisites = data.graph.edges
        .filter((e) => e.kind === 'prerequisite')
        .map((e) => [e.from, e.to]);
      assert.deepEqual(report.prerequisites, [
        ['stage-2', 'stage-3'],
        ['stage-3', 'stage-4'],
      ]);
      assert.equal(report.stages.length, 6);
      assert.equal(report.sources.length, 3);
      assert.deepEqual(data.confirmations, []);
      assert.equal(report.stages[5], 'Sign-out and handover');
      report.methods.savedForm = Object.fromEntries(
        data.documentFields.filter((f) => f.layout === 'widget').map((f) => [f.label, f.value]),
      );
      report.methods.scannedCard = Object.fromEntries(
        data.documentFields.filter((f) => f.sourceId === data.sources[1].id).map((f) => [f.label, f.value]),
      );
      assert.equal(report.methods.scannedCard['Image review'], 'Pending');
      assert.equal(report.methods.savedForm['Count status'], 'Reconciled');
      assert.equal(Object.keys(report.methods.savedForm).length, 5);
      report.citedPage = data.graph.stages[3].citations.find((c) => c.quote === 'Prerequisites: Step 3').page;
      assert.equal(report.citedPage, 2);
      report.externalRequestsAndWrites = traffic;
      assert.deepEqual(traffic, []);
      assert.deepEqual(errors, []);
      const manifest = await page.request.get(base + '/cueveris-release.json');
      if (manifest.headers()['content-type']?.includes('json')) report.release = await manifest.json();
    } finally {
      await page.close();
    }
  }
  await writeFile(path.join(work, engine + '-verification.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(
    JSON.stringify({
      browser: report.browser,
      layouts: report.layouts,
      stages: report.stages.length,
      seconds: report.importSeconds,
      film: report.durationSeconds,
      release: report.release,
    }),
  );
} finally {
  await browser.close();
}
