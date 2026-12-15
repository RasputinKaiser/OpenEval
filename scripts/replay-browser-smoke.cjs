/** Local Chrome smoke. Requires playwright-core and an isolated replay-fixture source. */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.OPENEVAL_REPLAY_URL || 'http://127.0.0.1:3188';
const fixture = path.resolve('.test-data/replay-browser/traces/demo.jsonl');
const original = fs.readFileSync(fixture, 'utf8');
const report = { checks: [], errors: [] };
const output = process.env.OPENEVAL_REPLAY_SHOTS || '/tmp/openeval-replay-shots';
fs.mkdirSync(output, {recursive:true});
(async () => {
 const browser = await chromium.launch({channel:'chrome',headless:true});
 const context = await browser.newContext({viewport:{width:1440,height:1100}});
 const page = await context.newPage(); page.on('pageerror', e=>report.errors.push(e.message));
 let manifestFailures=0;
 page.on('requestfailed',r=>{if(r.url().includes('/api/collection/replay?') && r.failure()?.errorText==='net::ERR_INTERNET_DISCONNECTED') manifestFailures++;});
 const selected = () => page.locator('.replay-event[aria-pressed="true"]');
 async function check(name, fn) { await fn(); report.checks.push(name); console.log(`PASS ${name}`); }
 async function waitSelection(sequence) { await page.waitForFunction(n=>document.querySelector('.replay-event[aria-pressed="true"]')?.getAttribute('aria-label')?.startsWith(`Event ${n}:`),sequence); }
 try {
  const fresh = await context.request.get(`${base}/api/collection/replay?sourceId=replay-fixture&sessionId=replay-demo&refresh=1`);
  assert.equal(fresh.status(),200);
  await page.goto(`${base}/collection/replay?sourceId=replay-fixture&sessionId=replay-demo`);
  await page.getByRole('button',{name:'Play',exact:true}).waitFor();
  await waitSelection(1);
  await check('initially paused; play, pause and speed',async()=>{
   assert.equal(await page.getByRole('button',{name:'Pause',exact:true}).count(),0);
   await page.getByLabel('Playback speed').selectOption('8');
   await page.getByRole('button',{name:'Play',exact:true}).click();
   await page.waitForTimeout(450);
   await page.getByRole('button',{name:'Pause',exact:true}).click();
   assert.notEqual(await selected().getAttribute('aria-label'),'Event 1: Codex session');
  });
  await check('next error and paired call',async()=>{
   await page.getByLabel('Replay position',{exact:true}).fill('0');
   await page.getByRole('button',{name:'Next error',exact:true}).click(); await waitSelection(7);
   await page.getByRole('button',{name:'Inspect paired call',exact:true}).click(); await waitSelection(6);
  });
  await check('search and deep link restore',async()=>{
   await page.getByLabel('Search indexed evidence').fill('empty-cart');
   await page.waitForTimeout(450);
   assert.ok((await page.locator('.replay-event').allTextContents()).every(t=>t.includes('empty-cart')));
   await page.locator('.replay-event').first().click();
   const href=page.url(); assert.ok(href.includes('event='));
   await page.reload(); await page.locator('.replay-event[aria-pressed="true"]').waitFor();
   assert.ok((await selected().innerText()).includes('empty-cart'));
   await page.getByLabel('Search indexed evidence').fill(''); await page.waitForTimeout(350);
  });
  await check('child track and return',async()=>{
   await page.getByRole('button',{name:/Boundary reviewer/}).click();
   await page.waitForFunction(()=>document.querySelector('.replay-metrics strong')?.textContent==='3');
   assert.ok(page.url().includes('track=replay-child'));
   await page.getByRole('button',{name:/Checkout recovery/}).click();
   await page.waitForFunction(()=>document.querySelector('.replay-metrics strong')?.textContent==='13');
  });
  await check('live append preserves investigation; jump to live',async()=>{
   await page.getByRole('button',{name:'Follow live',exact:true}).click();
   await page.locator('.replay-event-list').evaluate(el=>{el.scrollTop=0;});
   await page.getByRole('button',{name:/^Event 2:/}).click();
   const eventId=new URL(page.url()).searchParams.get('event');
   fs.appendFileSync(fixture,JSON.stringify({type:'event_msg',timestamp:'2026-09-27T14:01:30Z',payload:{type:'agent_message',message:'Synthetic live append: review completed.'}})+'\n');
   await page.waitForFunction(()=>document.querySelector('.replay-metrics strong')?.textContent==='14');
   assert.equal(new URL(page.url()).searchParams.get('event'),eventId);
   await waitSelection(2);
   await page.getByRole('button',{name:/Jump to live/}).click(); await waitSelection(14);
  });
  await check('source rewrite pauses follow; explicit refresh rebuilds',async()=>{
   fs.writeFileSync(fixture, fs.readFileSync(fixture,'utf8').replace('Repair the checkout validation','Review the checkout validation'));
   await page.getByRole('alert').filter({hasText:'changed incompatibly'}).waitFor({timeout:15000});
   assert.equal(await page.getByRole('button',{name:'Follow live',exact:true}).isDisabled(),true);
   await page.getByRole('button',{name:'Refresh source',exact:true}).click();
   await page.getByRole('button',{name:'Follow live',exact:true}).waitFor();
   await waitSelection(1);
  });
  await check('disconnect and reconnect retain selection',async()=>{
   await page.getByRole('button',{name:'Follow live',exact:true}).click();
   await page.locator('.replay-event-list').evaluate(el=>{el.scrollTop=0;});
   await page.getByRole('button',{name:/^Event 2:/}).click();
   const beforeFailures=manifestFailures;
   await context.setOffline(true);
   await page.getByRole('status').filter({hasText:'Disconnected'}).waitFor({timeout:15000});
   await page.waitForTimeout(250);
   assert.equal(manifestFailures-beforeFailures,1,'backoff must not burst immediate retries');
   await context.setOffline(false);
   await page.getByRole('status').filter({hasText:'Following'}).waitFor({timeout:20000});
   await waitSelection(2);
   await page.getByRole('button',{name:'Stop following',exact:true}).click();
   await page.getByLabel('Replay position',{exact:true}).fill('0');
  });
  await check('keyboard event stepping',async()=>{
   await page.locator('h1').click(); await page.keyboard.press('ArrowRight'); await waitSelection(2);
   await page.keyboard.press('ArrowLeft'); await waitSelection(1);
   await page.keyboard.press('Space'); await page.getByRole('button',{name:'Pause',exact:true}).waitFor();
   await page.keyboard.press('Space'); await page.getByRole('button',{name:'Play',exact:true}).waitFor();
   await page.getByLabel('Replay position',{exact:true}).fill('1'); await waitSelection(2);
  });
  await check('transcript evidence and return preserve position',async()=>{
   const eventId=new URL(page.url()).searchParams.get('event');
   const evidence=page.getByRole('link',{name:'Open transcript evidence',exact:true});
   assert.ok((await evidence.getAttribute('href')).includes('record=2'));
   await evidence.click(); await page.waitForURL('**/collection/session?**');
   await page.locator('#turn-1').waitFor();
   await page.goBack(); await waitSelection(2);
   assert.equal(new URL(page.url()).searchParams.get('event'),eventId);
  });
  await check('raw source unavailable retains projections until refresh',async()=>{
   await page.getByRole('button',{name:'Follow live',exact:true}).click();
   const moved=fixture+'.unavailable'; fs.renameSync(fixture,moved);
   try {
    await page.getByRole('status').filter({hasText:'Source unavailable'}).waitFor({timeout:15000});
    assert.equal(await page.locator('.replay-metrics strong').first().innerText(),'14');
    assert.equal(await page.getByRole('button',{name:'Follow live',exact:true}).isDisabled(),true);
   } finally { fs.renameSync(moved,fixture); }
   await page.getByRole('button',{name:'Refresh source',exact:true}).click(); await waitSelection(1);
  });
  await check('desktop light and dark; no overflow',async()=>{
   await page.getByRole('button',{name:/Boundary reviewer/}).waitFor();
   report.desktopViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
   for(const theme of ['light','dark']) {
    await page.evaluate(theme=>{document.documentElement.classList.toggle('light',theme==='light');},theme);
    await page.waitForTimeout(450);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await page.screenshot({path:path.join(output,`desktop-${theme}.png`),fullPage:true});
   }
  });
  await check('390px layout, panel switching, reduced motion',async()=>{
   await page.setViewportSize({width:390,height:844}); await page.emulateMedia({reducedMotion:'reduce'});
   report.mobileViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
   for(const theme of ['light','dark']) {
    await page.evaluate(theme=>{document.documentElement.classList.toggle('light',theme==='light');},theme);
    await page.waitForTimeout(450);
    await page.getByRole('button',{name:'Events',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await page.getByRole('button',{name:'Agents',exact:true}).click(); assert.equal(await page.locator('.replay-agents').isVisible(),true);
    await page.getByRole('button',{name:'Evidence',exact:true}).click(); assert.equal(await page.locator('.replay-evidence').isVisible(),true);
    await page.screenshot({path:path.join(output,`mobile-${theme}.png`),fullPage:true});
   }
   assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
  });
  await check('redaction applies to previews and expanded source evidence',async()=>{
   await page.setViewportSize({width:1440,height:1100});
   await page.getByRole('button',{name:'Follow live',exact:true}).click();
   const secret='sk-'+'abcdefghijklmnopqrstuvwxyz';
   fs.appendFileSync(fixture,JSON.stringify({type:'event_msg',timestamp:'2026-09-27T14:01:40Z',payload:{type:'user_message',message:`Synthetic redaction fixture: ${secret} at /Users/testoperator/demo`}})+'\n');
   await page.waitForFunction(()=>document.querySelector('.replay-metrics strong')?.textContent==='15');
   await page.getByRole('button',{name:/Jump to live/}).click(); await waitSelection(15);
   await page.locator('.replay-raw summary').click(); await page.locator('.replay-raw pre').waitFor();
   assert.equal((await page.locator('.replay-evidence').innerText()).includes(secret),false);
   assert.equal((await page.locator('.replay-evidence').innerText()).includes('/Users/testoperator'),false);
   await page.getByRole('button',{name:'Redaction: on',exact:true}).click();
   assert.ok((await page.locator('.replay-raw pre').innerText()).includes(secret));
   await page.getByRole('button',{name:'Redaction: off',exact:true}).click();
   await page.getByRole('button',{name:'Stop following',exact:true}).click();
  });
  await check('large session virtual rows, random seeking and bounded Chrome heap',async()=>{
   await page.setViewportSize({width:1440,height:1100});
   const began=Date.now();
   await page.goto(`${base}/collection/replay?sourceId=replay-fixture&sessionId=replay-large`);
   await page.locator('.replay-event').first().waitFor();
   report.largeFirstWindowMs=Date.now()-began;
   await page.waitForFunction(()=>document.querySelector('.replay-metrics strong')?.textContent==='12,001',{},{timeout:60000});
   const cdp=await context.newCDPSession(page);
   await cdp.send('HeapProfiler.collectGarbage');
   const before=await cdp.send('Runtime.getHeapUsage');
   let maximumRows=0;
   for(const position of [10500,4000,11990,10000,0]) {
    await page.getByLabel('Replay position',{exact:true}).fill(String(position));
    await waitSelection(position+1);
    maximumRows=Math.max(maximumRows,await page.locator('.replay-event').count());
    assert.ok(new URL(page.url()).searchParams.has('event'));
   }
   await cdp.send('HeapProfiler.collectGarbage');
   const after=await cdp.send('Runtime.getHeapUsage');
   report.largeSession={events:12001,maximumRenderedRows:maximumRows,heapBeforeBytes:before.usedSize,heapAfterBytes:after.usedSize};
   assert.ok(maximumRows<=16); assert.ok(after.usedSize<64*1024*1024);
  });
  await check('unavailable parent preserves the tree and returning track position',async()=>{
   await page.goto(`${base}/collection/replay?sourceId=replay-fixture&sessionId=replay-orphan`);
   await page.getByRole('button',{name:/missing-parent/}).waitFor();
   await page.getByRole('button',{name:/^Event 2:/}).click();
   const prior=new URL(page.url()).searchParams.get('event');
   await page.getByRole('button',{name:/missing-parent/}).click();
   await page.getByRole('status').filter({hasText:'Source unavailable'}).waitFor();
   await page.getByRole('button',{name:/Orphan fixture/}).click(); await waitSelection(2);
   assert.equal(new URL(page.url()).searchParams.get('event'),prior);
  });
  assert.deepEqual(report.errors,[]); report.checks.push('no browser page errors');
 } finally { fs.writeFileSync(fixture,original); await context.request.get(`${base}/api/collection/replay?sourceId=replay-fixture&sessionId=replay-demo&refresh=1`).catch(()=>{}); await browser.close(); fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)); }
})().catch(e=>{console.error(e);process.exitCode=1;});
