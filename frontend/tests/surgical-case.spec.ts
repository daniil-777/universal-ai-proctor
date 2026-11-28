import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('../src/assets/surgical-case/', import.meta.url));
const sums: Record<string, string> = JSON.parse(await readFile(directory + 'checksums.json', 'utf8'));
const orderedFiles = [
  'operative-teaching-brief.pdf',
  'theatre-observation-scan.jpg',
  'specimen-handover.pdf',
];
const titles = [
  'Team time-out',
  'Exposure and orientation',
  'Critical view of safety review',
  'Cystic duct and artery control',
  'Gallbladder separation and retrieval',
  'Sign-out and handover',
];

async function home(page: Page) {
  const writes: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (!['http:', 'https:'].includes(u.protocol)) return route.continue();
    if (u.origin !== origin || !['GET', 'HEAD'].includes(route.request().method())) {
      writes.push(route.request().method() + ' ' + u.origin + u.pathname);
      return route.abort();
    }
    if (u.pathname.startsWith('/api/'))
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    return route.continue();
  });
  await page.goto('/#surgical-case');
  return { section: page.getByRole('region', { name: 'Laparoscopic cholecystectomy' }), writes };
}
async function exported(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export guide' }).click();
  return JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
}

test('built-in surgical case reads real OCR and form values, with six source-cited stages', async ({
  page,
}) => {
  const { section, writes } = await home(page);
  await section.getByRole('button', { name: 'Process example' }).click();
  const stages = section.getByRole('list', { name: 'Extracted stage titles' }).getByRole('listitem');
  await expect(stages).toHaveCount(6, { timeout: 60000 });
  for (let i = 0; i < titles.length; i++) await expect(stages.nth(i)).toContainText(titles[i]);
  await section.getByText('Processing details', { exact: true }).click();
  await expect(
    section.locator('.doc-reading-details li').filter({ hasText: 'theatre-observation-scan.jpg' }),
  ).toContainText('OCR');
  await section.getByRole('button', { name: 'Open case guide' }).click();
  const data = await exported(page);
  expect(data.sources.map((s: { id: string }) => s.id)).toEqual(orderedFiles.map((name) => sums[name]));
  expect(data.graph.stages.map((s: { title: string }) => s.title)).toEqual(titles);
  expect(
    data.graph.edges
      .filter((e: { kind: string }) => e.kind === 'prerequisite')
      .map((e: { from: string; to: string }) => [e.from, e.to]),
  ).toEqual([
    ['stage-2', 'stage-3'],
    ['stage-3', 'stage-4'],
  ]);
  expect(data.graph.stages[3].citations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceName: 'operative-teaching-brief.pdf',
        page: 2,
        quote: 'Prerequisites: Step 3',
      }),
    ]),
  );
  const widgets = data.documentFields.filter((f: { layout: string }) => f.layout === 'widget');
  expect(widgets.map((f: { label: string; value: string }) => [f.label, f.value])).toEqual([
    ['Case reference', 'SIM-LC-04'],
    ['Specimen label', 'Gallbladder'],
    ['Count status', 'Reconciled'],
    ['Receiving team', 'Recovery simulation team'],
    ['Review status', 'Awaiting faculty review'],
  ]);
  expect(data.documentFields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceId: sums['theatre-observation-scan.jpg'],
        label: 'Image review',
        value: 'Pending',
      }),
    ]),
  );
  expect(data.confirmations).toEqual([]);
  await page.getByRole('button', { name: 'Session setup' }).click();
  await section.getByRole('button', { name: 'Open case guide' }).click();
  await expect(page.getByText('3 sources · 6 stages · 0 confirmed')).toBeVisible();
  expect(writes).toEqual([]);
});

test('downloaded files use the regular multi-file picker after a failed example fetch', async ({
  page,
}, info) => {
  const { section, writes } = await home(page);
  await page.route(
    '**/*operative-teaching-brief*.pdf',
    (route) => route.fulfill({ status: 503, body: 'Unavailable' }),
    { times: 1 },
  );
  await section.getByRole('button', { name: 'Process example' }).click();
  await expect(section.getByRole('alert')).toContainText('Operative teaching brief');
  await expect(section.locator('.doc-audit')).toHaveCount(0);
  const files = [];
  for (const link of await section.locator('a[download]').all()) {
    const pending = page.waitForEvent('download');
    await link.click();
    const download = await pending;
    const name = download.suggestedFilename();
    const file = info.outputPath(name);
    await download.saveAs(file);
    expect(
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex'),
    ).toBe(sums[name]);
    files.push(file);
  }
  expect(files).toHaveLength(3);
  const selection = page.waitForEvent('filechooser');
  await section.getByRole('button', { name: 'Upload documents' }).click();
  await (await selection).setFiles(files);
  await section.getByRole('button', { name: 'Review extracted stages' }).click({ timeout: 60000 });
  expect((await exported(page)).graph.stages.map((s: { title: string }) => s.title)).toEqual(titles);
  expect(writes).toEqual([]);
});

test('the narrated film loads on demand with captions, a transcript and keyboard dismissal', async ({
  page,
}) => {
  const movies: string[] = [];
  page.on('request', (req) => {
    if (/case-walkthrough[^/]*\.mp4/.test(req.url())) movies.push(req.url());
  });
  const { section } = await home(page);
  expect(movies).toEqual([]);
  const trigger = section.getByRole('button', { name: 'Watch the surgical document walkthrough' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Surgical document walkthrough' });
  const player = dialog.locator('video');
  await expect.poll(() => player.evaluate((v) => v.duration)).toBeGreaterThan(90);
  await expect(player.locator('track')).toHaveAttribute('srclang', 'en');
  const captions = await player.locator('track').getAttribute('src');
  expect(captions).toMatch(/\.vtt/);
  const chapter = dialog.getByRole('combobox', { name: 'Chapter', exact: true });
  await expect(chapter.locator('option')).toHaveCount(9);
  await player.evaluate(async (v) => {
    v.muted = true;
    await v.play();
  });
  await chapter.selectOption('4');
  await expect.poll(() => player.evaluate((v) => v.currentTime)).toBeGreaterThan(50.41);
  const toggle = dialog.getByRole('button', { name: 'English captions' });
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => player.locator('track').evaluate((t) => t.track.cues?.length ?? 0))
    .toBeGreaterThan(20);
  const transcript = await dialog.getByRole('link', { name: 'Download transcript' }).getAttribute('href');
  expect(await (await page.request.get(transcript!)).text()).toContain('Trace a prerequisite');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('retry verifies the example bytes and preserves an existing unrelated guide', async ({ page }) => {
  const { section, writes } = await home(page);
  await page.getByTestId('local-document-input').setInputFiles({
    name: 'orientation-notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Step 1 — Log the training session'),
  });
  await page.getByRole('button', { name: 'Review document guide' }).waitFor();
  await page.route(
    '**/*theatre-observation-scan*.jpg',
    (route) => route.fulfill({ status: 200, contentType: 'image/jpeg', body: 'partial image' }),
    { times: 1 },
  );
  const process = section.getByRole('button', { name: 'Process example' });
  await process.click();
  await expect(section.getByRole('alert')).toContainText('could not be verified');
  await process.click();
  await section.getByRole('button', { name: 'Open case guide' }).click({ timeout: 60000 });
  const data = await exported(page);
  expect(data.sources.map((s: { name: string }) => s.name)).toEqual([
    'orientation-notes.txt',
    ...orderedFiles,
  ]);
  expect(data.graph.stages.map((s: { title: string }) => s.title)).toEqual(
    expect.arrayContaining(['Log the training session', ...titles]),
  );
  expect(writes).toEqual([]);
});
test('phone homepage serves its smaller artwork and both keyboard shortcuts reach their sections', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { section, writes } = await home(page);
  await page.goto('/');
  const hero = page.getByRole('region', { name: 'Video review, stage by stage.' });
  await expect(hero.getByRole('heading', { level: 1 })).toBeVisible();
  const image = hero.locator('picture img');
  await image.evaluate((element: HTMLImageElement) => element.decode());
  expect(await image.evaluate((element: HTMLImageElement) => element.currentSrc)).toMatch(
    /endoscopy-studio-small/,
  );
  const geometry = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(geometry[0]).toBe(geometry[1]);
  for (const [link, target] of [
    [
      hero.getByRole('link', { name: 'Explore the surgical case' }),
      section.getByRole('heading', { level: 2 }),
    ],
    [
      hero.getByRole('link', { name: 'Set up your session' }),
      page.getByRole('heading', { name: 'Set up your session' }),
    ],
  ]) {
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(target).toBeInViewport();
  }
  expect(writes).toEqual([]);
});
