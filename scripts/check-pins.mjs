import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = await mkdtemp(path.join(tmpdir(), 'sidebar-pin-test-')), extension = path.join(root, 'extension');
await cp('dist', extension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*'];
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
await build({ entryPoints: ['extension/drawn.mjs'], outfile: path.join(extension, 'drawn.js'), bundle: true, minify: true, format: 'iife', target: 'chrome128', loader: { '.css': 'text' }, define: { __LIGHT_RAIL_TEST_OPEN__: 'true' } });
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><title>' + req.url + '</title><style>body{margin:0;background:#f8f9fa;font:16px sans-serif}main{padding:64px}</style><main><h1>固定标签回归</h1><p>仅独立临时页面，未读取业务内容。</p></main>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let context;
const checks = [];
try {
  context = await chromium.launchPersistentContext(path.join(root, 'profile'), { headless: true, viewport: { width:1280, height:900 }, executablePath:process.env.BOOKMARK_CHROMIUM_EXECUTABLE, args:['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker'), id = new URL(worker.url()).hostname;
  const control = await context.newPage(); await control.goto('chrome-extension://' + id + '/popup.html');
  const items = [
    {url:origin + '/exact',title:'精确入口'},
    {url:origin + '/ui/#first',title:'旧路由'},
    {url:origin + '/login?redirect_uri=%2Ftarget',title:'登录旧地址'},
    {url:origin + '/tasks/a?mode=1',title:'任务A'},
    {url:origin + '/separate/a',title:'同图标同名称'},
    {url:origin + '/separate/b',title:'同图标同名称'},
  ];
  const pins = await worker.evaluate(async ({origin,items}) => {
    await chrome.storage.local.set({ favorites:{ initialized:true,items } });
    const tabs=[];
    for (const url of ['/exact','/ui/#next','/target','/tasks/a?mode=1','/tasks/a?mode=2','/exact'])
      tabs.push(await chrome.tabs.create({url:origin+url,pinned:true,active:false}));
    return tabs.map(t=>({id:t.id,url:t.url||t.pendingUrl}));
  }, {origin,items});
  const page=await context.newPage(); await page.goto(origin+'/start');
  const windowId=await worker.evaluate(async()=> (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0].windowId);
  const request=async(type,payload)=>{
    const reply=await control.evaluate(data=>chrome.runtime.sendMessage(data),{type,payload,windowId});
    if (!reply.ok) throw Error(reply.error); return reply.value;
  };
  await request('drawnEnable'); await page.locator('.rail-mark').hover();
  await page.locator('.ws-pinned .ws-pin').last().waitFor();
  const rows=await page.locator('.ws-pinned .ws-pin').evaluateAll(rows=>rows.map(row=>Number(row.dataset.tabId)));
  assert.deepEqual(rows,pins.map(t=>t.id));
  assert.equal(await page.locator('.ws-pinned .ws-favorite').count(),0);
  assert.equal(await page.getByRole('button',{name:'常用入口',exact:true}).getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('.ws-favorite').count(),0);
  assert.deepEqual((await worker.evaluate(()=>chrome.storage.local.get('favorites'))).favorites,{initialized:true,items});
  checks.push('legacy saved launchers never appear in the live pin bar; six actual pins remain in Chrome order including two real same-URL tabs');
  checks.push('saved section defaults closed and creates no hidden launcher rows or icons; no storage migration or tab/bookmark deletion');
  await page.getByRole('button',{name:'常用入口',exact:true}).click();
  const savedUrls=await page.locator('.ws-favorite').evaluateAll(rows=>rows.map(row=>row.dataset.url));
  assert.deepEqual(savedUrls,[items[1].url,items[2].url,items[4].url,items[5].url]);
  checks.push('exact URL matches are display-deduplicated; changed route/login and same-title different-path links remain available in saved section');
  const before=(await worker.evaluate(()=>chrome.tabs.query({}))).length;
  const pinButton=page.locator('.ws-pin').filter({has:page.locator('[data-tab-id="'+pins[1].id+'"]')}).locator('.ws-tab');
  await pinButton.click();
  await control.waitForFunction(async id=>(await chrome.tabs.get(id)).active,pins[1].id);
  assert.equal((await worker.evaluate(()=>chrome.tabs.query({}))).length,before);
  checks.push('clicking a live pin activates its real tab ID rather than reopening its stale saved URL');
  // In headless Chrome, bringToFront alone need not update chrome.tabs.active.
  // Explicitly return the test tab to active before exercising event refresh.
  await page.bringToFront();
  await worker.evaluate(async url => { const tab=(await chrome.tabs.query({})).find(t=>t.url===url); await chrome.tabs.update(tab.id,{active:true}); },origin+'/start');
  await page.locator('.rail-mark').hover();
  await worker.evaluate(({id,url})=>chrome.tabs.update(id,{url,active:false}),{id:pins[1].id,url:origin+'/navigated'});
  await page.getByRole('button',{name:'切换工作页 /navigated',exact:true}).waitFor();
  assert.equal(await page.locator('.ws-pinned .ws-pin').count(),6);
  checks.push('live pin navigation updates one row in place; it does not append a copied launcher');
  await worker.evaluate(async ({id,url})=>{
    const start=(await chrome.tabs.query({})).find(t=>t.url===url); await chrome.tabs.update(start.id,{active:true});
    if (!(await chrome.tabs.get(start.id)).active) throw Error('test observer is not active');
    await chrome.tabs.remove(id);
  },{id:pins[0].id,url:origin+'/start'});
  await page.locator('.ws-pin[data-tab-id="'+pins[0].id+'"]').waitFor({state:'hidden'});
  assert.equal(await page.locator('.ws-pinned .ws-pin').count(),5);
  assert.equal(await page.getByRole('button',{name:'常用入口 精确入口',exact:true}).count(),0); // second real pin still owns exact URL
  await worker.evaluate(id=>chrome.tabs.remove(id),pins[5].id);
  await page.locator('.ws-pin[data-tab-id="'+pins[5].id+'"]').waitFor({state:'hidden'});
  const toggle=page.getByRole('button',{name:'常用入口',exact:true});
  if(await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
  await page.getByRole('button',{name:'常用入口 精确入口',exact:true}).waitFor();
  checks.push('closing the last matching pin removes only its live row and reveals the retained saved link without reopening anything');
  await toggle.click(); assert.equal(await page.locator('.ws-favorite').count(),0);
  await page.setViewportSize({width:420,height:260}); await page.locator('.rail-mark').hover();
  const box=await page.locator('.ws-tree').boundingBox(); assert.ok(box.height>40);
  await page.getByRole('button',{name:'常用入口',exact:true}).click();
  await page.getByRole('button',{name:'常用入口 旧路由',exact:true}).click({button:'right'});
  await page.getByRole('menuitem',{name:'移除常用入口（保留网页）',exact:true}).waitFor();
  const menu=await page.locator('.ws-context-menu').boundingBox(); assert.ok(menu.x>=0 && menu.y>=0 && menu.x+menu.width<=420 && menu.y+menu.height<=260);
  await page.keyboard.press('Escape');
  checks.push('saved links still have their existing right-click management and fit a narrow/short viewport');
  await writeFile(`artifacts/pins-validation-${manifest.version}.json`,JSON.stringify({version:manifest.version,checks,failures:[],note:'Disposable local test profile only; no daily Chrome profile, user bookmarks, authentication values, screenshot or recording.'},null,2));
  console.log('固定栏生命周期回归通过：'+checks.length+'项');
} finally { await context?.close(); await new Promise(resolve=>server.close(resolve)); await rm(root,{recursive:true,force:true}); }
