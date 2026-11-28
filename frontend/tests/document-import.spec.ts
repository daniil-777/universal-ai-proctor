import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const examples = fileURLToPath(new URL('../../packages/document-intelligence/examples/label-station/', import.meta.url));

test('a transient OCR startup failure is isolated to one image in a batch',async({page})=>{
  const traffic=await offlineApp(page);
  let attempts=0;
  await page.context().route('**/document-readers/languages/eng.traineddata.gz',route=>{
    attempts++;
    if(attempts===1)return route.fulfill({status:503,headers:{'Cache-Control':'no-store'},body:'Unavailable'});
    return route.fallback();
  });
  const next=fileURLToPath(new URL('../../packages/document-intelligence/examples/formats/calibration-card.png',import.meta.url));
  await page.getByTestId('local-document-input').setInputFiles([examples+'station-card.png',next]);
  await page.getByRole('button',{name:'Review document guide'}).click({timeout:25_000});
  await expect(page.getByRole('button',{name:/calibration-card.png.*1 page/})).toBeVisible();
  expect(attempts).toBeGreaterThanOrEqual(2);
  expect(traffic.external).toEqual([]);expect(traffic.writes).toEqual([]);
});

test('undo respects alternative prerequisites through the document guide and JSON export',async({page})=>{
  const traffic=await offlineApp(page);
  const text='Step 1 — Scan the code\nStep 2 — Enter the code\nStep 3 — Open the ledger\nRequires: Step 1 or 2\nStep 4 — Close the ledger\nRequires: Step 3';
  await page.getByTestId('local-document-input').setInputFiles({name:'ledger.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await page.getByRole('button',{name:'Review document guide'}).click();
  const select=page.getByLabel('Current stage');
  for(const i of [1,2,3,4]){
    await select.selectOption('stage-'+i);
    await page.getByRole('button',{name:'Confirm stage manually'}).click();
  }
  await select.selectOption('stage-1');await page.getByRole('button',{name:'Undo confirmation'}).click();
  await select.selectOption('stage-4');await expect(page.getByRole('button',{name:'Undo confirmation'})).toBeVisible();
  await select.selectOption('stage-2');await page.getByRole('button',{name:'Undo confirmation'}).click();
  await select.selectOption('stage-4');await expect(page.getByRole('button',{name:'Confirm stage manually'})).toBeDisabled();
  const next=page.waitForEvent('download');await page.getByRole('button',{name:'Export guide'}).click();
  const data=JSON.parse(await readFile((await (await next).path())!,'utf8'));
  expect(data.confirmations).toEqual([]);expect(traffic).toEqual({writes:[],external:[],errors:[]});
});

async function offlineApp(page: Page) {
  const origin=new URL(test.info().project.use.baseURL!).origin;
  const writes: string[] = [], external: string[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if (!['GET','HEAD'].includes(route.request().method())) { writes.push(route.request().method() + ' ' + url.pathname); return route.abort(); }
    if (url.pathname.startsWith('/api/')) {
      return route.fulfill({status:503, contentType:'application/json', body:'{"error":"Offline fixture"}'});
    }
    return route.continue();
  });
  await page.goto('/');
  return {writes, external, errors};
}

test('local video, two documents, OCR frame match, prerequisites, citations and export', async ({page}, testInfo) => {
  // Reproduce a browser decoder returning an empty first frame before it presents the video.
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    let first = true;
    CanvasRenderingContext2D.prototype.drawImage = function(...args: Parameters<typeof draw>) {
      if (first && args[0] instanceof HTMLVideoElement) { first = false; return; }
      return Reflect.apply(draw, this, args);
    };
  });
  const traffic = await offlineApp(page);
  // Choose the video first: the browser must wait until it knows which guidance path is active.
  await page.getByTestId('intro-video-input').setInputFiles(examples+'stations.webm');
  await page.getByTestId('local-document-input').setInputFiles([examples+'work-instruction.md', examples+'packing-record.csv']);
  await expect(page.getByText('2 sources · 2 stages', {exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Open workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Document guide',exact:true})).toBeVisible();
  const selector = page.getByLabel('Current stage');
  await selector.selectOption({label:'2. Attach green label'});
  await expect(page.getByRole('button',{name:'Confirm stage manually'})).toBeDisabled();
  await page.getByRole('button',{name:'Check current frame'}).click();
  await expect(page.getByRole('region',{name:'Suggested stage'})).toContainText('Scan blue barcode', {timeout:45_000});
  await page.screenshot({path:testInfo.outputPath('desktop-guide.png'), fullPage:true});
  await page.getByRole('button',{name:'Inspect suggestion'}).click();
  await page.getByRole('button',{name:'Confirm stage manually'}).click();
  await expect(page.getByText('Operator confirmed at 0:00')).toBeVisible();
  await selector.selectOption({label:'2. Attach green label'});
  await expect(page.getByRole('button',{name:'Confirm stage manually'})).toBeEnabled();
  await page.getByText(/^Source evidence \(/).click();
  await page.getByRole('button',{name:/work-instruction.md · section 1, line/}).first().click();
  await expect(page.getByRole('dialog')).toContainText('Attach green label');
  await page.keyboard.press('Escape');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button',{name:'Export guide'}).click();
  const download = await downloaded;
  const json = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(json.graph.stages).toHaveLength(2); expect(json.confirmations).toHaveLength(1);
  expect(json.confirmations[0].kind).toBe('operator');
  await page.getByRole('button',{name:'Session setup'}).click();
  await page.getByRole('button',{name:'Review document guide'}).click();
  await expect(page.getByText(/2 sources · 2 stages · 1 confirmed/)).toBeVisible();
  expect(traffic).toEqual({writes:[], external:[], errors:[]});
});

test('labelled scan uses OCR evidence and preserves reviewed provenance', async ({page}) => {
    const traffic = await offlineApp(page);
    await page.getByTestId('local-document-input').setInputFiles(examples+'station-card.png');
    await page.getByRole('button',{name:'Review document guide'}).click();
    await page.getByRole('button',{name:/station-card.png.*1 page/}).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('img',{name:/Original page 1/})).toBeVisible();
    await dialog.getByText('Analyze this page', {exact:true}).click();
    await dialog.getByRole('button',{name:'Describe this figure'}).click();
    const suggestion = dialog.getByRole('listitem').filter({has: page.getByRole('button',{name:'Review as a stage'})});
    const barcode=suggestion.filter({hasText:/barcode/i}).first();
    await expect(barcode).toBeVisible();
    await barcode.getByRole('button').click();
    await dialog.getByLabel('Reviewed source text').fill('Stage: Scan the carton barcode at receiving');
    await dialog.getByRole('button',{name:'Save reading'}).click();
    await expect(dialog.getByRole('status')).toContainText('Source updated');
    await page.keyboard.press('Escape');
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button',{name:'Export guide'}).click();
    const data = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
    const block = data.sources[0].blocks.find((item: {derivedFrom?: {method:string}}) => item.derivedFrom?.method === 'source-evidence');
    expect(block.derivedFrom.quote).toMatch(/barcode/i);
    expect(block.method).toBe('operator');
    expect(traffic).toEqual({writes:[], external:[], errors:[]});
  });

test('the built-in packing example opens two sources and a playable local recording', async ({page}) => {
  const traffic = await offlineApp(page);
  await page.getByRole('button', {name:'Try packing example'}).click();
  await expect(page.getByRole('heading', {name:'Document guide',exact:true})).toBeVisible();
  await expect(page.getByText(/2 sources · 2 stages · 0 confirmed/)).toBeVisible();
  await expect(page.getByRole('button', {name:'Check current frame'})).toBeEnabled();
  expect(await page.locator('video').evaluate(el => el.duration)).toBeGreaterThan(3);
  await page.getByRole('button', {name:'Check current frame'}).click();
  await expect(page.getByRole('region', {name:'Suggested stage'})).toContainText('Scan blue barcode');
  expect(traffic).toEqual({writes:[], external:[], errors:[]});
});

test('phone import keeps partial failures, shows the scanned page and supports keyboard correction', async ({page}, testInfo) => {
  await page.setViewportSize({width:390,height:844});
  const traffic = await offlineApp(page);
  await page.getByTestId('local-document-input').setInputFiles([
    {name:'station-card.png', mimeType:'image/png', buffer:await readFile(examples+'station-card.png')},
    {name:'damaged.bin',mimeType:'application/octet-stream',buffer:Buffer.from('UNREADABLE TEST')},
  ]);
  await expect(page.getByRole('list',{name:'Import details'})).toContainText('damaged.bin');
  await page.getByRole('button',{name:'Review document guide'}).click();
  await page.getByRole('button',{name:/station-card.png.*1 page/}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img',{name:/Original page 1/})).toBeVisible();
  await expect(dialog).toHaveCSS('opacity','1');
  await page.screenshot({path:testInfo.outputPath('phone-source.png'), animations:'disabled'});
  await dialog.getByRole('button',{name:/Scan blue barcode/i}).first().click();
  await dialog.getByRole('button',{name:'Correct this reading'}).click();
  await dialog.getByLabel('Reviewed source text').fill('Stage: Inspect the carton barcode');
  await dialog.getByRole('button',{name:'Save reading'}).click();
  await expect(dialog.getByRole('status')).toContainText('Source updated');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Current stage').locator('option')).toContainText(['Inspect the carton barcode']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(traffic).toEqual({writes:[], external:[], errors:[]});
});

test('unlabelled photograph uses the in-browser visual model with application APIs offline', async ({page})=>{
  test.skip(process.env.CUEVERIS_TEST_BROWSER_MODEL!=='1', 'Set CUEVERIS_TEST_BROWSER_MODEL=1 to exercise the installed weight pack.');
  test.setTimeout(150_000);
  const traffic=await offlineApp(page);
  const photo=fileURLToPath(new URL('../../packages/document-intelligence/tests/semantic/coffee.jpg',import.meta.url));
  await page.getByTestId('local-document-input').setInputFiles(photo);
  await page.getByRole('button',{name:'Review document guide'}).click();
  await page.getByRole('button',{name:/coffee.jpg.*1 page/}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('img')).toBeVisible();
  await dialog.getByText('Analyze this page',{exact:true}).click();
  await dialog.getByRole('button',{name:'Describe this figure'}).click();
  const response=dialog.locator('.doc-proposals li').filter({hasText:'Browser model'});
  await expect(response).toContainText(/cup|mug|coffee|drink|liquid|beverage/i,{timeout:100_000});
  await response.getByRole('button',{name:'Review as a stage'}).click();
  await dialog.getByLabel('Reviewed source text').fill('Stage: Inspect the coffee cup');
  await dialog.getByRole('button',{name:'Save reading'}).click();
  await expect(dialog.getByRole('status')).toContainText('Source updated');
  await page.keyboard.press('Escape');
  const downloaded=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export guide'}).click();
  const data=JSON.parse(await readFile((await (await downloaded).path())!,'utf8'));
  expect(data.sources[0].blocks.some((b:{method:string;derivedFrom?:{method:string}})=>b.method==='operator' && b.derivedFrom?.method==='browser-model')).toBe(true);
  expect(traffic).toEqual({writes:[],external:[],errors:[]});
});

test('filled PDF widgets, form values and stage prerequisites survive export with a second workcard', async ({page})=>{
  const traffic=await offlineApp(page);
  const path=fileURLToPath(new URL('../../packages/document-intelligence/examples/field-station/',import.meta.url));
  await page.getByTestId('local-document-input').setInputFiles([path+'dispatch-release.pdf',path+'dispatch-record.csv']);
  await page.getByRole('button',{name:'Review document guide'}).click();
  await page.getByRole('button',{name:/dispatch-release.pdf.*1 page/}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText(/^Document fields \(/).click();
  await dialog.getByRole('button',{name:'000042',exact:true}).click();
  await expect(dialog.locator('.doc-source-blocks button[aria-current="true"]')).toContainText('Lot number: 000042');
  for (const value of ['000019','000007']) {
    await dialog.getByRole('button',{name:'Correct this reading'}).click();
    await dialog.getByRole('textbox',{name:'Reviewed value for Lot number'}).fill(value);
    await dialog.getByRole('button',{name:'Save reading'}).click();
    await expect(dialog.locator('.doc-source-blocks button[aria-current="true"]')).toContainText('Lot number: '+value);
  }
  await page.keyboard.press('Escape');
  const downloaded=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export guide'}).click();
  const data=JSON.parse(await readFile((await (await downloaded).path())!,'utf8'));
  const widgets=data.documentFields.filter((f:{layout:string})=>f.layout==='widget');
  expect(widgets.map((f:{value:string})=>f.value)).toEqual(['000007','R. Lake','02 min','C-07']);
  const source=data.sources.find((s:{id:string})=>s.id===widgets[0].sourceId);
  const block=source.blocks.find((b:{id:string})=>b.id===widgets[0].valueBlockId);
  expect(block).toMatchObject({originalText:'Lot number: 000042',method:'operator',formField:{label:'Lot number',value:'000007'}});
  expect(data.graph.stages).toHaveLength(2);
  expect(data.graph.stages[0].row.instruments).toMatch(/Barcode scanner/i);
  expect(data.graph.stages[1].prerequisites).toContain('Step 1');
  expect(data.graph.edges).toContainEqual(expect.objectContaining({
    kind:'prerequisite',from:data.graph.stages[0].id,to:data.graph.stages[1].id,
  }));
  expect(traffic).toEqual({writes:[],external:[],errors:[]});
});
