import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// This script owns only a disposable Chrome for Testing profile and local pages.
// It really closes/reopens that browser; it never closes the user's Chrome.
const root = await mkdtemp(path.join(tmpdir(), 'rail-restart-test-'));
const extension = path.join(root, 'extension');
const other = path.join(root, 'other-extension');
await cp('dist', extension, { recursive:true }); await mkdir(other);
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
const version = manifest.version;
manifest.host_permissions = ['http://127.0.0.1/*']; // test-only grant, absent from shipped manifest
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
await writeFile(path.join(other, 'manifest.json'), JSON.stringify({ manifest_version:3, name:'Restricted test page', version:'1.0', permissions:[] }));
await writeFile(path.join(other, 'page.html'), '<!doctype html><title>Other extension test</title><h1>Restricted extension page</h1>');
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><title>Startup test</title><style>body{margin:0}header{position:fixed;left:0;right:0;top:0}main{padding-top:50px}</style><header>Fixed header</header><main>Startup content</main>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const observations = [];
let context, worker, control, extensionId;
async function launch() {
  context = await chromium.launchPersistentContext(path.join(root, 'profile'), {
    channel:'chromium', headless:true, executablePath:process.env.BOOKMARK_CHROMIUM_EXECUTABLE,
    args:['--disable-extensions-except=' + extension + ',' + other, '--load-extension=' + extension + ',' + other, '--restore-last-session'],
  });
  worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  extensionId = new URL(worker.url()).hostname;
}
const settings = () => worker.evaluate(async () => ({
  local:await chrome.storage.local.get('drawnAutoStart'),
  session:await chrome.storage.session.get(['drawnWindows', 'drawnDisabledWindows', 'drawnRestoreVersion']),
}));
async function verifyRail(page, label) {
  await page.locator('#light-drawn-sidebar').waitFor({ timeout:8000 });
  await page.waitForFunction(() => document.getElementById('light-drawn-rail-spacing'));
  const value = await page.evaluate(() => ({
    width:document.getElementById('light-drawn-sidebar').getBoundingClientRect().width,
    rootLeft:document.documentElement.getBoundingClientRect().left,
    headerLeft:document.querySelector('header').getBoundingClientRect().left,
    closedShadow:document.getElementById('light-drawn-sidebar').shadowRoot === null,
  }));
  assert.equal(value.width, 56); assert.ok(value.rootLeft >= 55.9); assert.ok(value.headerLeft >= 55.9);
  assert.equal(value.closedShadow, true);
  observations.push({ case:label, ...value });
}
async function message(type, target) {
  const tab = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url), target.url());
  await worker.evaluate(id => chrome.tabs.update(id, {active:true}), tab.id);
  if (!control || control.isClosed()) { control = await context.newPage(); await control.goto('chrome-extension://' + extensionId + '/popup.html'); }
  await worker.evaluate(id => chrome.tabs.update(id, {active:true}), tab.id);
  const reply = await control.evaluate(({type,windowId}) => chrome.runtime.sendMessage({type,windowId}), {type,windowId:tab.windowId});
  assert.equal(reply.ok, true); return tab;
}
try {
  await launch();
  const page = await context.newPage(); await page.goto(origin + '/first');
  await verifyRail(page, 'first-run-default-on-no-click');
  assert.equal((await settings()).local.drawnAutoStart, true);
  const backgroundEvent = context.waitForEvent('page');
  await worker.evaluate(async origin => { await chrome.tabs.create({url:origin + '/background', active:false}); }, origin);
  const background = await backgroundEvent; await background.waitForLoadState();
  assert.equal(await background.locator('#light-drawn-sidebar').count(), 0);
  observations.push({ case:'background-not-injected', checked:true });
  await context.close(); context = null; control = null;

  await launch();
  const restored = context.pages().find(page => page.url() === origin + '/first');
  if (restored) { await restored.bringToFront(); await verifyRail(restored, 'actual-browser-restart-restored-tab'); }
  const second = await context.newPage(); await second.goto(origin + '/second');
  await verifyRail(second, 'actual-browser-restart-new-tab-no-enable');
  assert.equal((await settings()).local.drawnAutoStart, true);
  await message('drawnDisable', second);
  await second.locator('#light-drawn-sidebar').waitFor({state:'detached'});
  assert.equal((await settings()).local.drawnAutoStart, false);
  observations.push({ case:'explicit-off-saved', settings:await settings() });
  await context.close(); context = null; control = null;

  await launch();
  const off = await context.newPage(); await off.goto(origin + '/off');
  // Synchronize with complete and an actual extension response; no blind sleep.
  await message('drawnStatus', off);
  assert.equal(await off.locator('#light-drawn-sidebar').count(), 0);
  assert.equal((await settings()).local.drawnAutoStart, false);
  observations.push({ case:'actual-restart-keeps-explicit-off' });
  await message('drawnEnable', off); await verifyRail(off, 'explicit-enable-again');

  // Other-extension pages are categorically ineligible. Test Chrome's rejection
  // as well as our own no-injection behavior without reading another real profile.
  const otherPage = await context.newPage(); await otherPage.goto('chrome://extensions/');
  const otherId = await otherPage.evaluate(() => {
    const manager = document.querySelector('extensions-manager');
    const list = manager?.shadowRoot?.querySelector('extensions-item-list');
    return [...(list?.shadowRoot?.querySelectorAll('extensions-item') || [])].find(item => item.data?.name === 'Restricted test page')?.data?.id;
  });
  assert.ok(otherId);
  await otherPage.goto('chrome-extension://' + otherId + '/page.html');
  const restricted = await worker.evaluate(async url => {
    const tab = (await chrome.tabs.query({})).find(tab => tab.url === url);
    try { await chrome.scripting.executeScript({target:{tabId:tab.id}, files:['drawn.js']}); return {rejected:false}; }
    catch { return {rejected:true}; }
  }, otherPage.url());
  assert.equal(restricted.rejected, true);
  assert.equal(await otherPage.locator('#light-drawn-sidebar').count(), 0);
  assert.equal((await settings()).local.drawnAutoStart, true);
  observations.push({ case:'other-extension-page-rejected-no-default-loss', ...restricted });

  await off.bringToFront(); await verifyRail(off, 'switch-back-from-restricted-page');
  await context.close(); context = null; control = null;
  await launch();
  const final = await context.newPage(); await final.goto(origin + '/final');
  await verifyRail(final, 'reenabled-choice-persists-next-restart');
  const result = { version, observations, failures:[], note:'Four launches of a disposable local Chrome for Testing profile. No daily Chrome restart, business page, user bookmark, screenshot, or recording.' };
  await writeFile(`artifacts/startup-validation-${version}.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await context?.close(); await new Promise(resolve => server.close(resolve)); await rm(root, {recursive:true,force:true});
}
