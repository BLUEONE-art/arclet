import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const temp=await mkdtemp(path.join(tmpdir(),'rail-paint-test-')),extension=path.join(temp,'extension');
await cp('dist',extension,{recursive:true});
const manifest=JSON.parse(await readFile(path.join(extension,'manifest.json'),'utf8'));
manifest.host_permissions=['http://127.0.0.1/*'];await writeFile(path.join(extension,'manifest.json'),JSON.stringify(manifest));
await build({entryPoints:['extension/drawn.mjs'],outfile:path.join(extension,'drawn.js'),bundle:true,minify:true,format:'iife',target:'chrome128',loader:{'.css':'text'},define:{__LIGHT_RAIL_TEST_OPEN__:'true'}});
const html=`<!doctype html><meta charset="utf-8"><title>画面过渡兼容回归</title><style>
body{margin:0;font:16px system-ui}.app{height:1100px;overflow:hidden;background:#f5f7fa}.pane{padding:80px 32px;overflow:hidden}h1{font-size:28px;margin:0 0 20px}.fixed{position:fixed;left:0;right:0;top:0;height:48px;background:#dfe6fc}.nav{position:fixed;left:0;top:48px;bottom:0;width:20px;background:#eef}.row{height:65px;border-bottom:1px solid #ddd;white-space:nowrap;overflow:hidden}.site-named{view-transition-name:site-card}
</style><div class="app"><div class="pane"><h1>标题必须完整且始终可见</h1><div class="site-named">网站原有命名过渡</div>${'<div class="row">版本记录 固定导航 不裁切不空白 1234567890</div>'.repeat(12)}</div></div><header class="fixed">固定导航</header><nav class="nav"></nav><script>
window.resizeCalls=0;new ResizeObserver(()=>{resizeCalls++;document.documentElement.style.setProperty('--site-width',document.body.clientWidth+'px')}).observe(document.body);
</script>`;
const server=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
let context;
try {
context=await chromium.launchPersistentContext(path.join(temp,'profile'),{channel:'chromium',headless:true,viewport:{width:1440,height:900},executablePath:process.env.BOOKMARK_CHROMIUM_EXECUTABLE,args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),id=new URL(worker.url()).hostname;
const control=await context.newPage();await control.goto('chrome-extension://'+id+'/popup.html');
const page=await context.newPage();await page.goto(origin);const tab=await worker.evaluate(async o=>(await chrome.tabs.query({})).find(t=>t.url===o+'/'),origin);
assert.equal((await control.evaluate(windowId=>chrome.runtime.sendMessage({type:'drawnEnable',windowId}),tab.windowId)).ok,true);await page.locator('#light-drawn-sidebar').waitFor();await page.mouse.move(1000,600);await page.waitForTimeout(350);
// Observe capture calls in the extension's actual isolated world, not the page
// world's Document wrapper (the two do not share monkey-patched methods).
await worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},func:()=>{
 const original=document.startViewTransition.bind(document);globalThis.__paintCalls=0;
 document.startViewTransition=callback=>{globalThis.__paintCalls++;return original(callback);};
}}),tab.id);
const captureCount=()=>worker.evaluate(async tabId=>(await chrome.scripting.executeScript({target:{tabId},func:()=>globalThis.__paintCalls}))[0].result,tab.id);
const frameResults=[];
for (const next of [260,56]) {
 const mark=page.locator('.rail-mark');await mark.dispatchEvent('click');
 await page.waitForFunction(()=>document.getAnimations().some(a=>a.effect?.pseudoElement==='::view-transition-new(root)'));
 const checks=await page.evaluate(()=>{
  const animations=document.getAnimations().filter(a=>a.effect?.pseudoElement?.startsWith('::view-transition'));
  animations.forEach(a=>{a.pause();a.currentTime=100});
  const pseudo=s=>getComputedStyle(document.documentElement,s);
  return {animations:animations.map(a=>({pseudo:a.effect.pseudoElement,frames:a.effect.getKeyframes()})),rootTransform:getComputedStyle(document.documentElement).transform,
   bodyTransform:getComputedStyle(document.body).transform,appTransform:getComputedStyle(document.querySelector('.app')).transform,
   paneTransform:getComputedStyle(document.querySelector('.pane')).transform,oldTransform:pseudo('::view-transition-old(root)').transform,newTransform:pseudo('::view-transition-new(root)').transform,
   railClip:pseudo('::view-transition-new(light-rail-motion)').clipPath,resizeCalls,rootLeft:document.documentElement.getBoundingClientRect().left,
   titleWidth:document.querySelector('h1').getBoundingClientRect().width,siteName:getComputedStyle(document.querySelector('.site-named')).viewTransitionName};
 });
 assert.equal(checks.rootTransform,'none');assert.equal(checks.bodyTransform,'none');assert.equal(checks.appTransform,'none');assert.equal(checks.paneTransform,'none');
 assert.notEqual(checks.oldTransform,'none');assert.notEqual(checks.newTransform,'none');assert.equal(checks.siteName,'none');assert.equal(checks.rootLeft,next);
 assert.ok(checks.animations.length>=3,'browser paint snapshots must animate');
 await page.screenshot({path:`artifacts/paint-${next===260?'expand':'collapse'}-middle-${manifest.version}.png`});frameResults.push(checks);
 await page.evaluate(()=>document.getAnimations().filter(a=>a.effect?.pseudoElement?.startsWith('::view-transition')).forEach(a=>a.finish()));
 await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-light-rail-transition'));
 assert.equal(await page.locator('.site-named').evaluate(n=>getComputedStyle(n).viewTransitionName),'site-card');
}
// A stationary cursor must not cause capture-generated leave/enter oscillation.
const beforeHold=await captureCount();
await page.mouse.move(28,200);await page.waitForTimeout(2500);
assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),260);
assert.equal(await captureCount(),beforeHold+1,'hover hold starts one capture, never oscillates');
await page.mouse.move(1000,600);await page.waitForTimeout(700);
assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),56);
// Rapid hover reversal queues only the latest intent. No overlapping captures.
for(let i=0;i<3;i++){await page.mouse.move(28,200);await page.waitForTimeout(40);await page.mouse.move(1000,600);await page.waitForTimeout(270)}
await page.mouse.move(28,200);await page.waitForTimeout(450);assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),260);
await page.mouse.move(1000,600);await page.waitForTimeout(650);assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),56);
assert.equal(await page.locator('#light-drawn-motion').count(),0);
// No captures of sensitive/media surfaces; reduced-motion is synchronous.
await page.evaluate(()=>{const input=document.createElement('input');input.type='password';document.body.append(input)});const count=await captureCount();
await page.locator('.rail-mark').dispatchEvent('click');await page.waitForTimeout(350);assert.equal(await captureCount(),count);
await page.locator('.rail-mark').dispatchEvent('click');await page.waitForTimeout(350);await page.locator('input[type="password"]').evaluate(n=>n.remove());
await page.emulateMedia({reducedMotion:'reduce'});await page.locator('.rail-mark').dispatchEvent('click');assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),260);assert.equal(await captureCount(),count);
await page.emulateMedia({reducedMotion:'no-preference'});await page.locator('.rail-mark').dispatchEvent('click');
await control.evaluate(windowId=>chrome.runtime.sendMessage({type:'drawnDisable',windowId}),tab.windowId);await page.locator('#light-drawn-sidebar').waitFor({state:'detached'});await page.waitForTimeout(400);
assert.equal(await page.locator('#light-drawn-motion').count(),0);assert.equal(await page.locator('html').evaluate(n=>n.getBoundingClientRect().left),0);
const result={version:manifest.version,frameResults,rapidReversal:true,sensitiveFallback:true,reducedMotion:true,cleanup:true,note:'Browser-owned view-transition pseudo paint layers only. Screenshots are paused intermediate actual pixels; no animation on live document/app elements.'};
await writeFile(`artifacts/paint-motion-validation-${manifest.version}.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
} finally {await context?.close();await new Promise(r=>server.close(r));await rm(temp,{recursive:true,force:true})}
