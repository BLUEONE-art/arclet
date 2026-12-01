import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = await mkdtemp(path.join(tmpdir(), 'arclet-dismiss-'));
const extension = path.join(root, 'extension'); await cp('dist', extension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*']; await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
await build({ entryPoints: ['extension/drawn.mjs'], outfile: path.join(extension, 'drawn.js'), bundle: true, minify: true, format: 'iife', target: 'chrome128', loader: { '.css': 'text' }, define: { __LIGHT_RAIL_TEST_OPEN__: 'true' } });
const html = '<!doctype html><title>Dismiss and static-fixed regression</title><style>body{margin:0;font:16px sans-serif}.app{display:flex;min-height:100vh}.placeholder{flex:0 0 200px}.outer{position:fixed;left:0;top:0;bottom:0;width:200px;background:#ddd;transition:width .2s}.inner{position:fixed;height:100%;overflow:auto;background:#eee;width:200px}.main{flex:1;min-width:0;padding:70px 30px}.scroll{height:300px;overflow:auto}.row{height:60px}h1{margin:0}</style><div class="app"><div class="placeholder"><aside class="outer"><div class="inner">Static-positioned inner fixed nav</div></aside></div><main class="main"><h1>Content left edge</h1><p class="blank">Page click target</p><div class="scroll">' + '<div class="row">Content</div>'.repeat(20) + '</div></main></div>';
const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html;charset=utf-8'); res.end(html); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = 'http://127.0.0.1:' + server.address().port;
let context; const observations = [], failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
try {
  context = await chromium.launchPersistentContext(path.join(root, 'profile'), { headless: true, viewport: { width: 1440, height: 900 }, executablePath: process.env.BOOKMARK_CHROMIUM_EXECUTABLE, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker'), id = new URL(worker.url()).hostname;
  const control = await context.newPage(); await control.goto('chrome-extension://' + id + '/popup.html');
  const folder = await worker.evaluate(async origin => { const folder = await chrome.bookmarks.create({ parentId: '1', title: 'Test group' }); await chrome.bookmarks.create({ parentId: folder.id, title: 'Target', url: origin + '/target' }); return folder.id; }, origin);
  const page = await context.newPage(); await page.goto(origin + '/observer');
  const tab = await worker.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url), page.url());
  await control.evaluate(windowId => chrome.runtime.sendMessage({ type: 'drawnEnable', windowId }), tab.windowId);
  await page.locator('.rail-mark').waitFor();
  const geometry = async label => {
    const result = await page.evaluate(() => {
      const box = selector => { const node = document.querySelector(selector), b = node.getBoundingClientRect(), css = getComputedStyle(node); return { x: b.x, right: b.right, width: b.width, left: css.left, margin: css.marginLeft, computedLeft: String(node.computedStyleMap().get('left')), owned: node.hasAttribute('data-light-drawn-layout') }; };
      return { rail: box('#light-drawn-sidebar'), outer: box('.outer'), inner: box('.inner'), content: box('.main') };
    });
    observations.push({ case: label, ...result });
    check(Math.abs(result.inner.x - result.outer.x) < 1, label + ': auto-positioned fixed child must not get a second rail offset');
    check(result.inner.right <= result.content.x + 1, label + ': inner nav must not cover the content');
  };
  await page.mouse.move(1000, 400); await page.waitForTimeout(500); await geometry('initial compact');
  await page.locator('.rail-mark').hover(); await page.waitForTimeout(400); await geometry('expanded');
  await page.mouse.move(900, 400);
  for (let i = 0; i < 12; i++) { await page.mouse.move(900 + i * 4, 400 + i); await page.waitForTimeout(45); }
  const continuous = await page.locator('#light-drawn-sidebar').evaluate(n => n.getBoundingClientRect().width);
  observations.push({ case: 'continuous pointer outside', width: continuous });
  check(continuous === 56, 'continuous mouse movement outside must not restart the collapse deadline');
  await page.waitForTimeout(450); await geometry('collapsed after motion');
  await page.locator('.rail-mark').hover(); await page.waitForTimeout(350);
  await page.getByRole('button', { name: '搜索分组 Test group', exact: true }).click();
  await page.getByRole('searchbox', { name: '搜索此分组' }).focus();
  await page.locator('.blank').click();
  const popupAfterClick = await page.locator('.ws-hover').isVisible();
  observations.push({ case: 'outside click focused search', popupAfterClick });
  check(!popupAfterClick, 'outside pointerdown must dismiss focused search immediately before any exit animation or backend work');
  await page.waitForTimeout(300);
  const clickWidth = await page.locator('#light-drawn-sidebar').evaluate(n => n.getBoundingClientRect().width);
  check(clickWidth === 56, 'outside click must finish collapsing promptly');
  // A long site scroll stream must not veto an explicit user dismissal.
  await page.locator('.rail-mark').hover(); await page.waitForTimeout(350);
  await page.getByRole('button', { name: '搜索分组 Test group', exact: true }).click();
  await page.getByRole('searchbox', { name: '搜索此分组' }).focus();
  await page.locator('.scroll').evaluate(node => { node.scrollTop += 10; });
  await page.locator('.blank').click();
  check(!await page.locator('.ws-hover').isVisible(), 'outside click during scroll closes the focused popup synchronously');
  await page.waitForTimeout(240);
  check(await page.locator('#light-drawn-sidebar').evaluate(n => n.getBoundingClientRect().width) === 56, 'outside dismissal is not held by the scroll busy debounce');
  // Delayed capture update callback must not re-expand after a forced dismissal.
  await page.waitForTimeout(400); // Let the synthetic scroll resize settle before testing capture.
  await worker.evaluate(async tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
    globalThis.__originalDismissTransition = document.startViewTransition;
    globalThis.__dismissCaptureCalls = 0;
    // Controlled transition contract: skip ends the paint layer, but the queued
    // update callback can still arrive late. No real page is instrumented here.
    document.startViewTransition = callback => {
      globalThis.__dismissCaptureCalls++;
      let finish;
      const finished = new Promise(resolve => { finish = resolve; });
      setTimeout(() => { callback(); finish(); }, 700);
      return { ready: Promise.resolve(), finished, skipTransition: () => finish() };
    };
  } }), tab.id);
  await page.mouse.move(28, 20);
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-light-rail-transition'), null, { timeout: 5000 });
  await page.locator('.blank').click();
  await page.waitForTimeout(900);
  const lateCaptureWidth = await page.locator('#light-drawn-sidebar').evaluate(n => n.getBoundingClientRect().width);
  observations.push({ case: 'outside click cancels delayed capture', width: lateCaptureWidth });
  check(lateCaptureWidth === 56, 'late capture callback does not undo the explicit page click collapse');
  await worker.evaluate(async tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => { document.startViewTransition = globalThis.__originalDismissTransition; delete globalThis.__originalDismissTransition; } }), tab.id);
  await page.locator('.rail-mark').hover(); await page.waitForTimeout(350);
  // The extension runs in an isolated world. Delay the opening request there,
  // not just on the page Document wrapper. Only this temporary test profile.
  await worker.evaluate(async tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (...args) => ['open', 'openLibrary', 'activate'].includes(args[0]?.type) ? new Promise(resolve => setTimeout(resolve, 1200)).then(() => original(...args)) : original(...args);
  } }), tab.id);
  await page.getByRole('button', { name: '搜索分组 Test group', exact: true }).click();
  await page.getByRole('button', { name: '打开单页 Target', exact: true }).click();
  check(!await page.locator('.ws-hover').isVisible(), 'choosing one search result must close its popup before a slow opening response');
  await page.waitForTimeout(1400);
  await writeFile('artifacts/dismiss-validation-' + manifest.version + '.json', JSON.stringify({ version: manifest.version, observations, failures, note: 'Disposable synthetic fixed/auto-positioned navigation and delayed request; no business page recording.' }, null, 2));
  console.log(JSON.stringify({ version: manifest.version, observations, failures }, null, 2));
  if (!process.env.RAIL_BASELINE) assert.deepEqual(failures, []);
} finally { await context?.close(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
