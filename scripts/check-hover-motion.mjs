import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const temp=await mkdtemp(path.join(tmpdir(),'rail-hover-test-')), extension=path.join(temp,'extension');
await cp('dist',extension,{recursive:true});
const manifest=JSON.parse(await readFile(path.join(extension,'manifest.json'),'utf8'));
manifest.host_permissions=['http://127.0.0.1/*']; await writeFile(path.join(extension,'manifest.json'),JSON.stringify(manifest));
const html=`<!doctype html><meta charset="utf-8"><title>悬停动画逐帧回归</title><style>
body{margin:0;font:16px system-ui}.app{display:flex;flex-direction:column;min-height:100vh}header{height:48px;background:#fff}.main{display:flex;flex:1;overflow:hidden}.content{flex:1;min-width:0;padding:32px;background:#f6f7fa}.row{height:84px;white-space:nowrap;overflow:hidden;border-bottom:1px solid #ddd}.fixed{position:fixed;left:0;right:0;top:0;height:48px;transition:all .3s;background:white}.fixed-nav{position:fixed;left:0;top:48px;width:48px;bottom:0;transition:left .3s,width .3s;background:#eef}.watermark{position:fixed;inset:0;pointer-events:none;overflow:hidden}.probe{position:absolute;left:48px;right:0;top:70px}.responsive{width:100%;}
</style><div class="app"><header></header><div class="main"><main class="content"><h1>正文必须连续让位而不是跳闪</h1><div class="responsive">${'<div class="row">名称 描述 标签 版本记录 内容 内容 内容 内容 内容</div>'.repeat(25)}</div></main></div></div><div class="fixed">固定导航</div><nav class="fixed-nav">导航</nav><div class="probe">绝对定位</div><div class="watermark"></div><script>
window.metrics={resizeCount:0,changes:0};
new ResizeObserver(()=>{metrics.resizeCount++; document.documentElement.style.setProperty('--app-measured-width',document.body.clientWidth+'px'); document.querySelector('.fixed').classList.toggle('measured'); const content=document.querySelector('.responsive'); content.style.visibility='hidden'; requestAnimationFrame(()=>{content.style.visibility='visible';}); }).observe(document.body);
</script>`;
const server=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); const origin='http://127.0.0.1:'+server.address().port;
let context;
try{
context=await chromium.launchPersistentContext(path.join(temp,'profile'),{channel:'chromium',headless:true,viewport:{width:1440,height:900},executablePath:process.env.BOOKMARK_CHROMIUM_EXECUTABLE,args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'), id=new URL(worker.url()).hostname;
const control=await context.newPage();await control.goto('chrome-extension://'+id+'/popup.html');
const page=await context.newPage();await page.addInitScript(()=>{document.startViewTransition=undefined});await page.goto(origin); const tab=await worker.evaluate(async origin=>(await chrome.tabs.query({})).find(t=>t.url===origin+'/'),origin);
assert.equal((await control.evaluate(windowId=>chrome.runtime.sendMessage({type:'drawnEnable',windowId}),tab.windowId)).ok,true);
await page.locator('#light-drawn-sidebar').waitFor();
// The extension runs in Chrome's isolated world. Disable capture there, not only
// on the page's main-world Document wrapper, to test the true fallback path.
await worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},func:()=>{document.startViewTransition=undefined}}),tab.id);
await page.mouse.move(1000,500);await page.waitForTimeout(400);
await page.evaluate(()=>{ window.samples=[]; let last=performance.now(); const tick=t=>{const r=s=>{const n=document.querySelector(s),b=n.getBoundingClientRect();return {x:b.left,w:b.width,y:b.top,h:b.height};};samples.push({t,dt:t-last,rail:r('#light-drawn-sidebar'),root:r('html'),body:r('body'),fixed:r('.fixed'),nav:r('.fixed-nav'),content:r('.content'),probe:r('.probe'),resizeCount:metrics.resizeCount,animations:document.getAnimations().map(a=>({name:a.constructor.name,state:a.playState,time:a.currentTime,target:a.effect?.target?.tagName,properties:Object.keys(a.effect?.getKeyframes?.()[0] || {})}))});last=t;if(samples.length<200)requestAnimationFrame(tick);};requestAnimationFrame(tick); });
for(let i=0;i<3;i++){await page.locator('#light-drawn-sidebar').hover({position:{x:28,y:200}});await page.waitForTimeout(420);await page.mouse.move(1000,500);await page.waitForTimeout(520);}
await page.waitForTimeout(400);const samples=await page.evaluate(()=>samples);
const resizeCount=await page.evaluate(()=>metrics.resizeCount);
let lag=0,jumps=0,reverse=0,maxFrame=0,tooWide=0,wrongNav=0;
for(let i=1;i<samples.length;i++){const s=samples[i],p=samples[i-1];lag=Math.max(lag,Math.max(0,s.rail.w-s.root.x),Math.abs(s.fixed.x-s.root.x));maxFrame=Math.max(maxFrame,s.dt);if(Math.abs(s.rail.w-p.rail.w)>110)jumps++;if(s.body.w>1440-s.root.x+1)tooWide++;if(Math.abs(s.nav.x-s.root.x)>1)wrongNav++;if(i>1&&(s.rail.w-p.rail.w)*(p.rail.w-samples[i-2].rail.w)<-.1)reverse++;}
// Rapid reversal must cancel the old animation without running a stale completion
// beneath a rail that is already expanding again.
for(let i=0;i<6;i++){await page.locator('#light-drawn-sidebar').hover({position:{x:28,y:200}});await page.waitForTimeout(50);await page.mouse.move(1000,500);await page.waitForTimeout(270);}
await page.locator('#light-drawn-sidebar').hover({position:{x:28,y:200}});await page.waitForTimeout(350);
assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),260);
assert.equal(await page.locator('body').evaluate(n=>Math.round(n.getBoundingClientRect().width)),1180);
await page.mouse.move(1000,500);await page.waitForTimeout(500);
assert.equal(await page.locator('body').evaluate(n=>Math.round(n.getBoundingClientRect().width)),1384);
await page.emulateMedia({reducedMotion:'reduce'});
await page.locator('#light-drawn-sidebar').hover({position:{x:28,y:200}});await page.waitForTimeout(100);
assert.equal(await page.locator('#light-drawn-sidebar').evaluate(n=>n.getBoundingClientRect().width),260);
assert.equal(await page.locator('body').evaluate(n=>Math.round(n.getBoundingClientRect().width)),1180);
const result={version:manifest.version,resizeCount,lag,jumps,reverse,maxFrame,tooWide,wrongNav,rapidReversal:true,reducedMotion:true,samples,note:'Disposable synthetic responsive page updates root CSS variable and fixed header class on ResizeObserver; frame-level measurements, not static endpoints.'};
await writeFile('artifacts/hover-motion-validation-'+manifest.version+'.json',JSON.stringify(result,null,2));console.log(JSON.stringify({version:manifest.version,resizeCount,lag,jumps,reverse,maxFrame,tooWide,wrongNav,frames:samples.length}));
if(!process.env.RAIL_BASELINE){assert.ok(lag<1,'page and fixed header always stay outside the expanding rail');assert.equal(jumps,0,'rail has no large single-frame jumps');assert.equal(tooWide,0,'body fits actual reserved viewport');assert.equal(wrongNav,0,'nav never drifts relative to content');assert.ok(resizeCount<=8,'only one content width change per expand/collapse, not per frame');assert.ok(samples.every(s=>Math.abs(s.content.x-s.root.x)<1),'content never slides through website clipping ancestors');assert.ok(samples.every(s=>[56,260].includes(s.root.x)),'page uses only safe discrete layout states');assert.ok(samples.every(s=>s.animations.every(a=>a.properties.includes('width'))),'no website translation or HTML layout animation');}
}finally{await context?.close();await new Promise(resolve=>server.close(resolve));await rm(temp,{recursive:true,force:true});}
