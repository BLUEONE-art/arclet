import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = await mkdtemp(path.join(tmpdir(), 'rail-newpage-test-'));
const extension = path.join(root, 'extension'); await cp('dist', extension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
const version = manifest.version;
manifest.host_permissions = ['http://127.0.0.1/*'];
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
await build({ entryPoints: ['extension/drawn.mjs'], outfile: path.join(extension, 'drawn.js'), bundle: true,
  minify: true, format: 'iife', target: 'chrome128', loader: { '.css': 'text' }, define: { __LIGHT_RAIL_TEST_OPEN__: 'true' } });
const slow = new Set();
const html = `<!doctype html><html><head><meta charset="utf-8"><title>布局回归</title><style>
body{margin:0;font:16px -apple-system;background:#f8f9fb;color:#243042}
.header{position:fixed;left:0;right:0;top:0;height:50px;background:white}
.content{position:absolute;left:0;right:0;top:70px;bottom:0;overflow:auto;background:#fff}
.content h1{margin:0;padding:0} .spacer{height:1800px} .later{position:static}
</style></head><body><header class="header">固定页头</header><main class="content"><h1>绝对定位正文起点</h1><p>正文与导航应同步让位</p><div class="later">异步固定面板</div><div class="spacer"></div></main>`;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/slow.js')) { res.setHeader('Content-Type', 'text/javascript'); slow.add(res); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html + (req.url.startsWith('/slow') ? '<script src="/slow.js"></script>' : '') + '</body></html>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let context;
const observations = [], failures = [];
function check(value, message) { if (!value) failures.push(message); }
try {
  context = await chromium.launchPersistentContext(path.join(root, 'profile'), { channel: 'chromium', headless: true,
    executablePath: process.env.BOOKMARK_CHROMIUM_EXECUTABLE, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).hostname;
  const control = await context.newPage(); await control.goto('chrome-extension://' + extensionId + '/popup.html');
  const page = await context.newPage(); await page.goto(origin);
  const tab = await worker.evaluate(async origin => (await chrome.tabs.query({})).find(tab => tab.url === origin + '/'), origin);
  const enable = await control.evaluate(windowId => chrome.runtime.sendMessage({ type: 'drawnEnable', windowId }), tab.windowId);
  assert.equal(enable.ok, true);
  await page.locator('#light-drawn-sidebar').waitFor();
  const geometry = async target => target.evaluate(() => {
    const box = selector => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r ? { left:r.left, right:r.right, width:r.width } : null; };
    return { state:document.readyState, root:box('html'), rail:box('#light-drawn-sidebar'), header:box('.header'), content:box('.content'), later:box('.later'), viewport:innerWidth };
  });
  let g = await geometry(page); observations.push({ case:'absolute-compact', ...g });
  check(g.content.left >= 55.9, 'absolute content must not start behind compact rail');
  await page.locator('.rail-mark').hover();
  await page.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 260);
  g = await geometry(page); observations.push({ case:'absolute-expanded', ...g });
  check(g.content.left >= 259.9 && g.content.right <= g.viewport + .1, 'absolute content must move and shrink on hover');
  // Style changes on an existing element, plus a fixed child inside it.
  await page.evaluate(() => { const panel = document.querySelector('.later'); panel.style.cssText = 'position:fixed;left:0;right:0;top:140px;height:40px;background:#dae8f5'; panel.innerHTML = '<b style="position:fixed;left:0;top:145px">嵌套固定项</b>'; });
  await page.waitForTimeout(180);
  g = await geometry(page); observations.push({ case:'async-fixed-style', ...g });
  check(g.later.left >= 259.9, 'existing node becoming fixed after hydration must move');
  check(await page.locator('.later b').evaluate(node => node.getBoundingClientRect().left) >= 259.9, 'nested fixed elements keep one viewport offset');
  // Class changes must release and reapply owned styles rather than accumulate offsets.
  await page.evaluate(() => { const sheet = document.createElement('style'); sheet.textContent = '.later.in-flow{position:relative!important;left:0!important;width:auto!important}'; document.head.append(sheet); document.querySelector('.later').classList.add('in-flow'); });
  await page.waitForTimeout(180);
  check(await page.locator('.later').evaluate(node => !node.hasAttribute('data-light-drawn-layout')), 'class hydration releases no-longer-fixed adjustment');
  await page.locator('.later').evaluate(node => node.classList.remove('in-flow'));
  await page.waitForTimeout(180);
  check((await geometry(page)).later.left >= 259.9, 'removing hydration class reapplies one offset');
  // Orphan recovery matches a real extension reload without touching external styles.
  await page.evaluate(async source => {
    const { restoreOrphanRailLayout } = await import(URL.createObjectURL(new Blob([source], {type:'text/javascript'})));
    restoreOrphanRailLayout();
  }, await readFile('extension/rail-layout.mjs', 'utf8'));
  await page.waitForTimeout(180);
  check((await geometry(page)).later.left >= 259.9, 'active observer repairs only changed owned styles');
  // Full viewport absolute application root must not overflow on the right.
  await page.evaluate(() => { document.body.style.width = '100vw'; });
  await page.waitForTimeout(180); g = await geometry(page);
  check(g.content.left >= 259.9 && g.content.right <= g.viewport + .1, '100vw body must fit remaining page width');
  // Loading never reaches DOMContentLoaded until the held resource is released.
  const newPage = await context.newPage(); const started = Date.now();
  await newPage.goto(origin + '/slow', { waitUntil:'commit' });
  let early = true;
  try { await newPage.locator('.rail-mark').waitFor({ timeout:1600 }); } catch { early = false; }
  const earlyGeometry = await geometry(newPage); observations.push({ case:'slow-newpage', elapsedMs:Date.now()-started, ...earlyGeometry });
  check(early && earlyGeometry.state === 'loading' && earlyGeometry.content.left >= 55.9, 'new active page must show rail and spacing before DOMContentLoaded/load');
  if (early) {
    await newPage.locator('.rail-mark').hover(); await newPage.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 260);
  }
  for (const response of slow) response.end(''); slow.clear();
  await newPage.waitForLoadState(); await newPage.locator('.rail-mark').waitFor();
  if (early) check((await geometry(newPage)).rail.width === 260, 'loading completion must not collapse already hovered rail');
  // Completion/refresh must not collapse a rail already opened during loading.
  await newPage.locator('.rail-mark').hover(); await newPage.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 260);
  const newTab = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url), origin + '/slow');
  await worker.evaluate(async id => { await chrome.scripting.executeScript({ target:{ tabId:id }, files:['drawn.js'], injectImmediately:true }); }, newTab.id);
  await newPage.waitForTimeout(100);
  check((await geometry(newPage)).rail.width === 260, 'repeated injection must not collapse expanded rail');
  // Visibility restore and disable must leave the site unmodified.
  await worker.evaluate(id => chrome.tabs.update(id, {active:true}), tab.id);
  await page.bringToFront(); await page.locator('.rail-mark').waitFor();
  // This headless Chromium exposes all tabs as visible. Explicitly dispatch the
  // visibility lifecycle in this disposable page; do not call it natural tab hiding.
  const visibilityMode = await newPage.evaluate(() => document.visibilityState);
  if (visibilityMode !== 'hidden') await worker.evaluate(async id => {
    await chrome.scripting.executeScript({ target:{tabId:id}, func:() => {
      Object.defineProperty(document, 'visibilityState', { configurable:true, get:() => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    } });
  }, newTab.id);
  await newPage.waitForFunction(() => !document.querySelector('#light-drawn-rail-spacing'));
  check(await newPage.evaluate(() => !document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-tree').children.length), 'hidden page releases tree and spacing');
  if (visibilityMode !== 'hidden') await worker.evaluate(async id => {
    await chrome.scripting.executeScript({ target:{tabId:id}, func:() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); } });
  }, newTab.id);
  await newPage.bringToFront(); await newPage.locator('.ws-tree').waitFor();
  await newPage.waitForFunction(() => document.querySelector('#light-drawn-rail-spacing'));
  check((await geometry(newPage)).content.left >= 55.9, 'switching back restores narrow rail before interaction');
  await page.bringToFront(); await page.locator('.rail-mark').waitFor();
  await control.evaluate(windowId => chrome.runtime.sendMessage({ type:'drawnDisable', windowId }), tab.windowId);
  await page.locator('#light-drawn-sidebar').waitFor({ state:'detached' });
  const restored = await geometry(page); observations.push({ case:'disable-restore', ...restored });
  check(restored.root.left === 0 && restored.content.left === 0 && restored.later.left === 0, 'disable restores relative root and fixed page styles');
  check(await page.evaluate(() => !document.querySelector('[data-light-drawn-layout]')), 'no owned layout markers after disable');
  const result = { version, observations, failures, visibilityCheck: visibilityMode === 'hidden' ? 'native tab visibility' : 'synthetic visibility event: headless tabs report visible', note:'Disposable local pages and profile only; no user work pages, bookmarks, or private browser profile are read or changed.' };
  await writeFile(`artifacts/newpage-layout-validation-${version}.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!process.env.RAIL_BASELINE) assert.deepEqual(failures, []);
} finally {
  for (const response of slow) response.end('');
  await context?.close(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive:true, force:true });
}
