import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = await mkdtemp(path.join(tmpdir(), 'rail-transition-test-'));
const extension = path.join(root, 'extension'); await cp('dist', extension, { recursive:true });
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
const version = manifest.version;
manifest.host_permissions = ['http://127.0.0.1/*'];
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
const html = `<!doctype html><meta charset="utf-8"><title>固定导航动画回归</title><style>
body{margin:0;font:16px system-ui}header{position:fixed;left:0;right:0;top:0;height:40px;background:#111;color:white;transition:all .3s}
nav{position:fixed;left:0;top:40px;bottom:0;width:50px;background:#eef2f5;transition:width .3s,left .3s,color .3s}nav.active{color:#246}nav.wide{width:200px}main{padding:60px 20px;margin-left:50px}.content{position:absolute;left:50px;right:0;top:100px;height:100px;background:#edf6ff}
</style><header>网站页头</header><nav><button>首页</button><button>仓库</button><button>设置</button></nav><main><h1>标题和正文不能被导航盖住</h1></main><div class="content">绝对定位内容</div>`;
const server = http.createServer((_req,res) => { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(html); });
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let context;
try {
  context = await chromium.launchPersistentContext(path.join(root,'profile'), { channel:'chromium', headless:true,
    executablePath:process.env.BOOKMARK_CHROMIUM_EXECUTABLE, args:['--disable-extensions-except='+extension,'--load-extension='+extension] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).hostname;
  const control = await context.newPage(); await control.goto('chrome-extension://'+id+'/popup.html');
  const page = await context.newPage(); await page.goto(origin);
  const tab = await worker.evaluate(async origin => (await chrome.tabs.query({})).find(t => t.url === origin+'/'), origin);
  const enabled = await control.evaluate(windowId => chrome.runtime.sendMessage({type:'drawnEnable',windowId}),tab.windowId);
  assert.equal(enabled.ok,true); await page.locator('#light-drawn-sidebar').waitFor();
  const samples = [], failures = [];
  const sample = async (name, baseMargin = 0) => {
    const value = await page.evaluate(() => {
      const box = selector => { const n = document.querySelector(selector), r=n.getBoundingClientRect(),s=getComputedStyle(n); return {left:r.left,right:r.right,width:r.width,cssLeft:s.left,margin:s.marginLeft,transition:s.transition,inline:n.getAttribute('style'),owned:n.getAttribute('data-light-drawn-layout')}; };
      return {rail:box('#light-drawn-sidebar'),nav:box('nav'),header:box('header'),content:box('.content')};
    }); samples.push({name,...value});
    if (Math.abs(value.nav.left-value.rail.width-baseMargin)>.2) failures.push(name+': fixed nav drift');
    if (Math.abs(value.header.left-value.rail.width)>.2) failures.push(name+': fixed header lag');
    if (Math.abs(value.content.left-value.rail.width-50)>.2) failures.push(name+': absolute content drift');
    return value;
  };
  await page.mouse.move(900,500); await page.waitForTimeout(400); await sample('initial');
  for(let i=0;i<8;i++) {
    await page.locator('#light-drawn-sidebar').hover({position:{x:28,y:20}});
    await page.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width===260);
    // A common site selection/style update during our expansion must not read
    // an intermediate left from the site's own transition as its source offset.
    await page.locator('nav').evaluate(n => { n.classList.toggle('active'); n.style.backgroundColor=n.classList.contains('active')?'rgb(235, 241, 250)':'rgb(238, 242, 245)'; });
    await page.waitForTimeout(350); await sample('expanded-'+i);
    await page.mouse.move(900,500);
    await page.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width===56);
    await page.locator('nav').evaluate(n => n.classList.toggle('active'));
    await page.waitForTimeout(350); await sample('compact-'+i);
  }
  // The site's width/color transitions are still present for its narrow nav.
  const navTransition = await page.locator('nav').evaluate(n=>getComputedStyle(n).transition);
  if (!/width 0\.3s/.test(navTransition)) failures.push('site nav width animation was removed');
  await page.locator('nav').evaluate(n => n.classList.add('wide'));
  await page.waitForTimeout(350); assert.equal(await page.locator('nav').evaluate(n=>n.getBoundingClientRect().width),200);
  await page.locator('nav').evaluate(n => n.classList.remove('wide'));
  await page.waitForTimeout(350);
  // External site edits are not undone by disabling the extension.
  await page.locator('nav').evaluate(n=>{n.style.marginLeft='9px';});
  await page.waitForTimeout(350);
  await control.evaluate(windowId=>chrome.runtime.sendMessage({type:'drawnDisable',windowId}),tab.windowId);
  await page.locator('#light-drawn-sidebar').waitFor({state:'detached'}); await page.waitForTimeout(350);
  const restored = await page.locator('nav').evaluate(n=>({left:n.getBoundingClientRect().left,style:n.getAttribute('style'),transition:getComputedStyle(n).transition,owned:n.hasAttribute('data-light-drawn-layout')}));
  if (restored.left!==9 || restored.owned || !/left 0\.3s/.test(restored.transition)) failures.push('disable does not restore site transitions/margin');
  // Synthetic orphaned style from a retired content context, without requiring
  // an old archive or touching a daily browser profile.
  await control.evaluate(windowId=>chrome.runtime.sendMessage({type:'drawnEnable',windowId}),tab.windowId);
  await page.locator('#light-drawn-sidebar').waitFor();
  await worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},func:()=>{
    globalThis.__lightDrawnRail.dispose();
    const n=document.querySelector('nav');
    n.style.left='calc(246.209px + var(--light-drawn-offset))';
    n.style.setProperty('left',n.style.left,'important');
    n.setAttribute('data-light-drawn-layout',JSON.stringify({version:1,before:{left:{value:'',priority:''}},applied:{left:{value:n.style.left,priority:'important'}},style:n.getAttribute('style')}));
  }}),tab.id);
  // dispose restores the site's own transitions. Let that synthetic teardown
  // settle before testing the independently authored orphaned nav record.
  await page.waitForTimeout(350);
  await build({entryPoints:['extension/drawn.mjs'],outfile:path.join(extension,'drawn.js'),bundle:true,minify:true,format:'iife',target:'chrome128',loader:{'.css':'text'},define:{__LIGHT_RAIL_TEST_OPEN__:'false'}});
  await worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},files:['drawn.js'],injectImmediately:true}),tab.id);
  await page.locator('#light-drawn-sidebar').waitFor(); await page.mouse.move(900,500); await page.waitForTimeout(350);
  const migrated=await sample('old-context-upgrade',9);
  if (migrated.nav.cssLeft!=='0px'||Math.abs(migrated.nav.left-65)>.2)failures.push('old drifted override is not cleared on context upgrade');
  // Source margin is the site's 9px external edit from the previous disable.
  await control.evaluate(windowId=>chrome.runtime.sendMessage({type:'drawnDisable',windowId}),tab.windowId);
  await page.locator('#light-drawn-sidebar').waitFor({state:'detached'});
  const result={version,samples,failures,navTransition,restored,migrated,note:'Closed Shadow DOM build and synthetic orphan recovery in disposable local profile; no business page or user bookmark changes.'};
  await writeFile(`artifacts/layout-transitions-validation-${version}.json`,JSON.stringify(result,null,2));
  console.log(JSON.stringify({version,failures,initial:samples[0],last:samples.at(-1),navTransition,restored},null,2));
  if(!process.env.RAIL_BASELINE)assert.deepEqual(failures,[]);
} finally {await context?.close();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});}
