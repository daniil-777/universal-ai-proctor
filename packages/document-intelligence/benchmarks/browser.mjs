/** Compare the same user-visible work in two builds. Supply the fixture origin of each build. */
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const origin = new URL(process.env.CUEVERIS_BENCH_ORIGIN || 'http://127.0.0.1:8101').origin;
const legacy = process.env.CUEVERIS_BENCH_LEGACY === '1';
const runs = Number(process.env.CUEVERIS_BENCH_RUNS || 5);
const sample = fileURLToPath(new URL('../examples/label-station/', import.meta.url));
const browser = await chromium.launch({channel:'chrome', headless:true});
const results = [];
try {
  for (let n = 0; n < runs; n++) {
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();
    const forbidden = [], inference = [], weights = [];
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
      if (legacy && url.origin === 'http://127.0.0.1:8187') {
        inference.push(request.method()); return route.continue();
      }
      if (url.origin !== origin || (request.method() !== 'GET' && request.method() !== 'HEAD')) {
        forbidden.push(request.method() + ' ' + url.origin + url.pathname); return route.abort();
      }
      if (/\/api\//.test(url.pathname)) return route.fulfill({status:503,contentType:'application/json',body:'{}'});
      if (url.pathname.includes('/semantic/')) weights.push(url.pathname);
      return route.continue();
    });
    await page.goto(origin);
    const begin = performance.now();
    await page.getByTestId('local-document-input').setInputFiles([sample+'work-instruction.md',sample+'packing-record.csv']);
    await page.getByText('2 sources · 2 stages',{exact:true}).waitFor();
    const nativeMs = performance.now() - begin;
    await page.getByRole('button',{name:'Review document guide'}).click();
    await page.getByLabel('Current stage').selectOption({label:'2. Attach green label'});
    assert.equal(await page.getByRole('button',{name:'Confirm stage manually'}).isDisabled(), true);
    const scanStart = performance.now();
    await page.getByTestId('local-document-input').setInputFiles(sample+'station-card.png');
    const source = page.getByRole('button',{name:/station-card.png.*1 page/});
    await source.waitFor();
    const scanMs = performance.now() - scanStart;
    await source.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('img').waitFor();
    await dialog.locator('details').filter({has:page.locator('button').filter({hasText:'Describe this figure'})}).locator('summary').click();
    const figureMs = [];
    for (let pass=0;pass<2;pass++) {
      const start=performance.now();
      await dialog.getByRole('button',{name:'Describe this figure'}).click();
      await dialog.getByRole('button',{name:'Review as a stage'}).first().waitFor({timeout:90_000});
      await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] button')].some(button => button.textContent === 'Describe this figure' && !button.disabled));
      assert.match(await dialog.locator('.doc-proposals').innerText(), /barcode/i);
      figureMs.push(Math.round(performance.now()-start));
    }
    assert.deepEqual(forbidden, []);
    if (!legacy) assert.equal(weights.length,0,'A labelled page should never load the semantic model');
    results.push({nativeMs:Math.round(nativeMs),scanMs:Math.round(scanMs),figureMs,inferenceCalls:inference.length,semanticRequests:weights.length});
    await context.close();
  }
  console.log(JSON.stringify({version:1,browser:browser.version(),runs:results},null,2));
} finally {await browser.close();}
