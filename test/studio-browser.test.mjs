import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { studioExample } from '../lib/studio-example.mjs';
import { startStudio } from '../lib/studio.mjs';

test('Studio in Chrome keeps decisions, compares agent edits and undoes one file on a phone-sized screen', {
  skip: !process.env.ACR_BROWSER_TESTS, timeout:180000,
}, async t=>{
  const {chromium}=createRequire(import.meta.url)(process.env.ACR_BROWSER_TESTS);
  const fixture=studioExample();
  t.after(()=>fixture.cleanup());
  const server=await startStudio(fixture.options);
  const browser=await chromium.launch(process.env.ACR_BUNDLED_CHROMIUM==='1'?{}:
    {channel:'chrome',args:['--disable-crash-reporter','--disable-crashpad-for-testing']})
    .catch(async error=>{await server.close();throw error;});
  try {
    const p=await browser.newPage({viewport:{width:1340,height:860}});
    p.setDefaultTimeout(30000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(new URL(r.url()).origin!==new URL(server.url).origin) errors.push('unexpected external request');});
    const click=name=>p.getByRole('button',{name,exact:true}).first().click();
    const visible=text=>p.getByText(text,{exact:false}).first().waitFor({state:'visible'});
    await p.goto(server.url);
    await visible('Review · 3');
    assert.equal(new URL(p.url()).hash,'');
    await click('Accept file');
    await visible('Saved locally');
    await click('Tests');
    await click('Compare three versions');
    await visible('3 / 3');
    await p.getByLabel('Omit group').selectOption('Example B');
    await click('Test without these files');
    await visible('Without Example B ·');
    await click('Activity');
    await visible('Example A');await visible('Example B');
    const download=p.waitForEvent('download');
    await click('CSV');
    assert.match((await download).suggestedFilename(),/activity\.csv$/);
    await click('Review · 3');
    await p.setViewportSize({width:385,height:840});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await click('Ignore');await click('Unignore');
    const confirm=async()=>{
      await visible('Preview file restore');
      await p.getByPlaceholder('Type the exact file path').fill('checkout.mjs');
      await click('Confirm replace');
    };
    await click('Revert file');await confirm();
    await visible('Review · 2');
    await click('History');await click('Undo restore');await confirm();
    await visible('Review · 3');
    await click('Tests');await visible('3 / 3');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();await server.close();}
});
