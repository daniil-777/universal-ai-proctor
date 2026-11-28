import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

/** Drive the same upload and export controls as an operator. The API is offline and
 * outbound requests are blocked. Use a fresh context for an independent collection. */
export async function exportGuide(browser,files,origin=process.env.CUEVERIS_BENCH_ORIGIN || 'http://127.0.0.1:8101', {handwriting = false} = {}) {
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage(),outside=[];
  try{
    await context.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(!['http:','https:'].includes(u.protocol))return r.continue();
      if(u.origin!==new URL(origin).origin || !['GET','HEAD'].includes(r.request().method())){outside.push(u.origin);return r.abort();}
      if(u.pathname.includes('/api/'))return r.fulfill({status:503,contentType:'application/json',body:'{}'});
      return r.continue();
    });
    await page.goto(origin);
    if (handwriting) {
      await page.getByText('Recognition settings', {exact:true}).click();
      await page.getByLabel('Read English handwriting').check();
    }
    await page.getByTestId('local-document-input').setInputFiles(files);
    const review=page.getByRole('button',{name:'Review document guide'});
    await review.or(page.locator('.doc-notices li').first()).first().waitFor({timeout:180000});
    if(!await review.isVisible()){
      assert.deepEqual(outside,[]);
      return {sources:[],graph:{stages:[]},documentFields:[],fieldReviewCandidates:[],notices:await page.locator('.doc-notices').innerText()};
    }
    await review.click();
    const next=page.waitForEvent('download');
    await page.getByRole('button',{name:'Export guide'}).click();
    const guide=JSON.parse(await readFile(await (await next).path(),'utf8'));
    assert.deepEqual(outside,[]);
    return guide;
  }finally{await context.close();}
}
