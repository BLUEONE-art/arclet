import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = await mkdtemp(path.join(tmpdir(), 'rail-jitter-test-')), extension = path.join(root, 'extension');
await cp('dist', extension, {recursive:true});
const manifest = JSON.parse(await readFile(path.join(extension,'manifest.json'),'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*'];
await writeFile(path.join(extension,'manifest.json'), JSON.stringify(manifest));
await build({entryPoints:['extension/drawn.mjs'],outfile:path.join(extension,'drawn.js'),bundle:true,minify:true,format:'iife',target:'chrome128',loader:{'.css':'text'},define:{__LIGHT_RAIL_TEST_OPEN__:'true'}});
const html = '<!doctype html><title>Scroll and hover regression</title><style>body{margin:0;background:#121416;color:#eee;font:18px system-ui}.shell{height:100vh;display:flex;overflow:hidden}.nav{width:180px;background:#191d22}.scroll{flex:1;overflow:auto;min-width:0;padding:30px}.row{height:120px;border-bottom:1px solid #333}iframe{width:32%;height:100%;border:0}h1{margin:0}</style><div class="shell"><nav class="nav">Site navigation</nav><main class="scroll"><h1>Visible content anchor</h1>' + '<div class="row">Content remains readable during scroll and hover</div>'.repeat(50) + '</main></div>';
const server = http.createServer((req,res) => {
 res.setHeader('Content-Type','text/html;charset=utf-8');
 res.end(req.url.startsWith('/frame') ? '<!doctype html><style>body{background:#222;color:white;font:20px system-ui}</style><h1>Embedded document stays visible</h1>' : html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r)); const origin='http://127.0.0.1:'+server.address().port;
let context;
const observations=[],failures=[];
const check=(ok,message)=>{if(!ok)failures.push(message)};
try {
 context=await chromium.launchPersistentContext(path.join(root,'profile'),{channel:'chromium',headless:true,viewport:{width:1440,height:900},executablePath:process.env.BOOKMARK_CHROMIUM_EXECUTABLE,args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).hostname;
 const control=await context.newPage(); await control.goto('chrome-extension://'+id+'/popup.html');
 const page=await context.newPage(); await page.goto(origin);
 await page.locator('.rail-mark').waitFor(); await page.mouse.move(900,400); await page.waitForTimeout(700);
 const tab=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url),page.url());
 await worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},func:()=>{
  const original=document.startViewTransition.bind(document);globalThis.__jitterCaptures=0;
  document.startViewTransition=cb=>{globalThis.__jitterCaptures++;return original(cb)};
 }}),tab.id);
 const count=()=>worker.evaluate(async tabId=>(await chrome.scripting.executeScript({target:{tabId},func:()=>globalThis.__jitterCaptures}))[0].result,tab.id);
 const width=()=>page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width);
 // Retargeting/reconstruction can emit enter without a pointermove. Reproduce
 // the event contract, not a fabricated user pointer movement.
 const before=await count();
 await page.locator('.ws-drawn').dispatchEvent('mouseenter',{clientX:28,clientY:200});
 await page.waitForTimeout(650);
 observations.push({case:'stale-enter-with-cached-cursor-outside',captures:(await count())-before,width:await width()});
 check((await count())===before && await width()===56,'stale enter must not expand or capture without actual pointer movement');
 await page.mouse.move(1000,500); await page.waitForTimeout(650);
 const heldBefore=await count(); await page.mouse.move(28,200); await page.waitForTimeout(800);
 await page.locator('.ws-drawn').dispatchEvent('mouseleave',{clientX:800,clientY:200});
 await page.waitForTimeout(600);
 observations.push({case:'stale-leave-cursor-inside',captures:(await count())-heldBefore,width:await width()});
 check(await width()===260 && (await count())===heldBefore+1,'stale leave must not overwrite the actual cursor or cause collapse/expand cycling');
 await page.mouse.move(1000,500); await page.waitForTimeout(700);
 // Continuous scroll while the pointer crosses into the rail: no document
 // capture while scrolling, latest hover intent is fulfilled once idle.
 const scrollingBefore=await count();
 for(let i=0;i<10;i++){
  await page.locator('.scroll').evaluate(n=>n.scrollTop+=20);
  if(i===0)await page.mouse.move(28,210);
  await page.waitForTimeout(45);
 }
 const scrollingCount=await count();
 await page.waitForTimeout(650);
 observations.push({case:'scroll-crosses-rail',duringCaptures:scrollingCount-scrollingBefore,afterCaptures:(await count())-scrollingBefore,width:await width()});
 check(scrollingCount===scrollingBefore,'scrolling must not start a page snapshot transition');
 check(await width()===260 && (await count())===scrollingBefore+1,'idle hover restores exactly one smooth expansion');
 await page.mouse.move(1000,500); await page.waitForTimeout(700);
 const interruptedBefore=await count();
 await page.mouse.move(28,200);
 await page.waitForFunction(()=>document.documentElement.hasAttribute('data-light-rail-transition'));
 await page.locator('.scroll').evaluate(n=>n.scrollTop+=40);
 await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-light-rail-transition'));
 await page.waitForTimeout(500);
 observations.push({case:'scroll-interrupts-active-capture',captures:(await count())-interruptedBefore,width:await width()});
 check((await count())===interruptedBefore+1 && await width()===260,'scroll interrupts the old capture without restarting or losing the latest hover intent');
 await page.mouse.move(1000,500); await page.waitForTimeout(700);
 // The visible iframe must remain a live surface, not be put inside a document
 // paint capture which can blank embedded renderer surfaces.
 await page.evaluate(origin=>{const frame=document.createElement('iframe');frame.src=origin+'/frame';document.querySelector('.shell').append(frame)},origin);
 await page.frameLocator('iframe').locator('h1').waitFor();
 const iframeBefore=await count();
 await page.mouse.move(28,200);
 await page.waitForFunction(()=>document.getAnimations().some(a=>a.effect?.target===document.getElementById('light-drawn-sidebar') && a.playState==='running'));
 const middle=await page.evaluate(()=>{
  const host=document.getElementById('light-drawn-sidebar');
  const animations=document.getAnimations().filter(a=>a.effect?.target===host);
  animations.forEach(a=>{a.pause();a.currentTime=100});
  return {railWidth:host.getBoundingClientRect().width,rootLeft:document.documentElement.getBoundingClientRect().left,rootTransform:getComputedStyle(document.documentElement).transform,paintLayers:document.getAnimations().filter(a=>a.effect?.pseudoElement?.startsWith('::view-transition')).length};
 });
 await page.screenshot({path:`artifacts/jitter-iframe-middle-${manifest.version}.png`});
 check(middle.railWidth>56 && middle.railWidth<260 && middle.rootLeft===260 && middle.rootTransform==='none' && middle.paintLayers===0,'iframe midpoint is sidebar-only motion with stable live page');
 await page.evaluate(()=>document.getAnimations().filter(a=>a.effect?.target===document.getElementById('light-drawn-sidebar')).forEach(a=>a.finish()));
 await page.waitForTimeout(450);
 await page.screenshot({path:`artifacts/jitter-iframe-visible-${manifest.version}.png`});
 observations.push({case:'visible-iframe-safe-transition',captures:(await count())-iframeBefore,width:await width(),middle});
 check((await count())===iframeBefore,'visible iframe must not enter document-wide capture');
 check(await width()===260,'iframe page can still open sidebar');
 check(await page.frameLocator('iframe').locator('h1').isVisible(),'embedded document remains visible');
 // Wheel coordinates must supersede a cached point left in the rail even when
 // native scroll delivery doesn't emit a pointermove beforehand.
 await page.locator('.scroll').dispatchEvent('wheel',{clientX:800,clientY:400,deltaY:30});
 await page.waitForTimeout(700);
 observations.push({case:'wheel-updates-real-input-position',width:await width()});
 check(await width()===56,'wheel outside must collapse instead of reopening from stale cached pointer');
 await page.mouse.move(1000,500); await page.waitForTimeout(700);
 await page.locator('iframe').evaluate(n=>n.remove());
 // Real scroll outside a compact rail, plus late retargeting, stays compact.
 const outsideBefore=await count();
 await page.mouse.move(800,400);
 for(let i=0;i<6;i++){await page.mouse.wheel(0,80);await page.locator('.ws-drawn').dispatchEvent('mouseenter',{clientX:28,clientY:200});await page.waitForTimeout(70)}
 await page.waitForTimeout(500);
 observations.push({case:'wheel-outside-with-retargeting',captures:(await count())-outsideBefore,width:await width()});
 check((await count())===outsideBefore && await width()===56,'scroll outside must not open sidebar');
 const result={version:manifest.version,observations,failures,note:'Disposable dark split-view/scroll/iframe page only. Retargeting events are synthetic contract regressions; wheel scrolling and browser view transitions are real. No business-page recording.'};
 await writeFile(`artifacts/jitter-validation-${manifest.version}.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 if(!process.env.RAIL_BASELINE)assert.deepEqual(failures,[]);
} finally {await context?.close();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true})}
