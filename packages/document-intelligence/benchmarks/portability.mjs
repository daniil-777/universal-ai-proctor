/** Browser-engine smoke comparison. Run against a locally served production app with Playwright browsers installed. */
import {firefox,webkit} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const origin=new URL(process.env.CUEVERIS_BENCH_ORIGIN || 'http://127.0.0.1:8101').origin;
const fixture=fileURLToPath(new URL('../examples/label-station/',import.meta.url));
const results={};
for(const [name,launcher] of Object.entries({firefox,webkit})){
  const browser=await launcher.launch({headless:true,executablePath:process.env['CUEVERIS_'+name.toUpperCase()+'_EXECUTABLE'] || undefined});
  const page=await browser.newPage();
  try{
    const outside=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      if(!['http:','https:'].includes(url.protocol))return route.continue();
      if(url.origin!==origin || !['GET','HEAD'].includes(req.method())){outside.push(url.origin);return route.abort();}
      if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{}'});
      return route.continue();
    });
    await page.goto(origin);
    await page.getByTestId('local-document-input').setInputFiles([fixture+'work-instruction.md',fixture+'packing-record.csv']);
    await page.getByText('2 sources · 2 stages',{exact:true}).waitFor({timeout:45_000});
    await page.getByRole('button',{name:'Review document guide'}).click();
    await page.getByLabel('Current stage').selectOption({label:'2. Attach green label'});
    assert.ok(await page.getByRole('button',{name:'Confirm stage manually'}).isDisabled());
    await page.getByTestId('local-document-input').setInputFiles(fixture+'station-card.png');
    await page.getByRole('button',{name:/station-card.png.*1 page/}).click({timeout:60_000});
    const dlg=page.getByRole('dialog');
    await dlg.getByText('Analyze this page',{exact:true}).click();
    await dlg.getByRole('button',{name:'Find action passages'}).click();
    await dlg.locator('.doc-proposals').getByText(/scan blue barcode/i).first().waitFor();
    assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
    results[name]={version:browser.version(),nativeStages:2,prerequisiteBlocked:true,scanText:true,foreignRequests:outside.length,errors};
  }catch(error){
    results[name]={version:browser.version(),failure:String(error),appText:(await page.locator('body').innerText()).slice(-2200)};
  }finally{await browser.close();}
}
console.log(JSON.stringify(results,null,2));

if(Object.values(results).some(r=>r.failure)) process.exitCode=1;
