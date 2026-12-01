import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = await mkdtemp(path.join(tmpdir(), 'drawn-sidebar-test-'));
const extension = path.join(root, 'extension'); await cp('dist', extension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
const version = manifest.version;
const image = name => `artifacts/${name}-${version}.png`;
manifest.host_permissions = ['http://127.0.0.1/*'];
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
// Inspectable shadow only in the isolated test copy; distributed bundle stays closed.
await build({ entryPoints: ['extension/drawn.mjs'], outfile: path.join(extension, 'drawn.js'), bundle: true,
  minify: true, format: 'iife', target: 'chrome128', loader: { '.css': 'text' }, define: { __LIGHT_RAIL_TEST_OPEN__: 'true' } });
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const page = req.url.includes('page-') ? '测试工作页' + req.url.split('page-')[1] : '自绘侧栏体验';
  res.end('<!doctype html><meta charset="utf-8"><title>' + page + '</title><style>body{margin:0;font:16px -apple-system;background:#f5f7fb;color:#223}.fixed{position:fixed;left:0;right:0;top:0;height:56px;background:white;display:flex;align-items:center;padding:0 25px;border-bottom:1px solid #ddd}main{padding:100px 35px}.card{background:white;border:1px solid #ddd;border-radius:14px;padding:24px;max-width:650px}h1{font-size:30px}</style><div class="fixed">测试网页 · 固定导航</div><main><h1>' + page + '</h1><div class="card"><h2>网页与侧栏独立</h2><p>左侧默认只有一列图标，鼠标悬停展开；网页和固定导航同时让位。</p><p>分组完整目录只在悬停搜索中出现，选开哪页，工作区才加入哪页。</p></div></main>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let context;
try {
  context = await chromium.launchPersistentContext(path.join(root, 'profile'), { channel: 'chromium', headless: true,
    executablePath: process.env.BOOKMARK_CHROMIUM_EXECUTABLE, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).hostname;
  const control = await context.newPage(); await control.goto('chrome-extension://' + extensionId + '/popup.html');
  await worker.evaluate(async origin => {
    const folder = await chrome.bookmarks.create({ title: '工作控制台' });
    for (let i = 0; i < 10; i++) await chrome.bookmarks.create({ parentId: folder.id, title: ['控制台测试', '服务管理', '构建发布', '数据库'][i] || '测试工作页' + i, url: origin + '/page-' + i });
  }, origin);
  const page = await context.newPage(); await page.goto(origin); await page.setViewportSize({ width: 1280, height: 820 });
  const tab = await worker.evaluate(async origin => (await chrome.tabs.query({})).find(tab => tab.url === origin + '/'), origin);
  const enable = await control.evaluate(windowId => chrome.runtime.sendMessage({ type: 'drawnEnable', windowId }), tab.windowId);
  assert.equal(enable.ok, true);
  await page.locator('#light-drawn-sidebar').waitFor();
  const left = () => page.evaluate(() => document.documentElement.getBoundingClientRect().left);
  assert.equal(await left(), 56); assert.equal(await page.locator('.fixed').evaluate(node => node.getBoundingClientRect().left), 56);
  await page.mouse.move(800, 500); await page.screenshot({ path: image('drawn-compact') });
  const motionSamples = [];
  const sampleMotion = () => page.evaluate(async () => {
    const samples = [], start = performance.now();
    while (performance.now() - start < 320) {
      const host = document.querySelector('#light-drawn-sidebar');
      samples.push({ time: performance.now() - start, rail: host.getBoundingClientRect().width,
        page: document.querySelector('main').getBoundingClientRect().left, fixed: document.querySelector('.fixed').getBoundingClientRect().left,
        paint: document.getAnimations().filter(a => a.effect?.pseudoElement?.startsWith('::view-transition')).map(a => ({pseudo:a.effect.pseudoElement,transform:getComputedStyle(document.documentElement,a.effect.pseudoElement).transform})) });
      await new Promise(requestAnimationFrame);
    }
    return samples;
  });
  assert.equal(await page.locator('.ws-header strong').count(), 0);
  assert.equal(await page.locator('.ws-hint').count(), 0);
  const sampling = sampleMotion();
  await page.mouse.move(28,18);
  motionSamples.push(...await sampling);
  assert.ok(motionSamples.some(sample => sample.paint.some(p => p.pseudo.includes('root') && p.transform !== 'none') || sample.rail > 56.5 && sample.rail < 259.5), 'must paint intermediate browser layers or fallback rail frames, not an instant jump');
  assert.ok(motionSamples.every(sample => sample.page + .15 >= sample.rail && Math.abs(sample.fixed - sample.page) < .15), 'reserve full page space before the rail expands; never animate content through site clips');
  await page.waitForFunction(() => document.documentElement.getBoundingClientRect().left === 260);
  assert.equal(await page.locator('.fixed').evaluate(node => node.getBoundingClientRect().left), 260);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: '分组 工作控制台', exact: true }).hover();
  await page.locator('.ws-hover').waitFor({ state: 'visible' });
  const popupMotion = await page.locator('.ws-hover').evaluate(async popup => {
    const motion = popup.getAnimations()[0]; if (motion) await motion.finished;
    return { entrance: Boolean(motion), shadow: getComputedStyle(popup).boxShadow };
  });
  assert.ok(popupMotion.entrance, 'hover search has a lightweight entrance');
  await page.getByRole('searchbox', { name: '搜索此分组' }).fill('服务管理');
  await page.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelectorAll('.ws-result').length === 1);
  await page.screenshot({ path: image('drawn-search') });
  const before = (await worker.evaluate(() => chrome.tabs.query({}))).length;
  await page.locator('.ws-result').click();
  let activeTab = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]);
  const selectedPage = context.pages().find(p => p.url() === origin + '/page-1') || await context.waitForEvent('page');
  await selectedPage.waitForLoadState();
  await selectedPage.locator('#light-drawn-sidebar').waitFor();
  await selectedPage.locator('.rail-mark').hover();
  await selectedPage.locator('.ws-group-tabs .ws-tab').waitFor();
  assert.equal((await worker.evaluate(() => chrome.tabs.query({}))).length, before + 1);
  assert.equal(await selectedPage.locator('.ws-group-tabs .ws-tab').count(), 1);
  await selectedPage.getByRole('button', { name: '搜索分组 工作控制台', exact: true }).click();
  await selectedPage.getByRole('searchbox').fill('构建发布');
  await selectedPage.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelectorAll('.ws-result').length === 1);
  await selectedPage.locator('.ws-result').click();
  const second = context.pages().find(p => p.url() === origin + '/page-2') || await context.waitForEvent('page');
  await second.waitForLoadState(); await second.locator('#light-drawn-sidebar').waitFor();
  await second.locator('.rail-mark').hover();
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelectorAll('.ws-group-tabs .ws-tab').length === 2);
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 260);
  await second.screenshot({ path: image('drawn-workspace') });
  await second.getByRole('button', { name: '搜索分组 工作控制台', exact: true }).click();
  await second.getByRole('searchbox').focus();
  await second.getByRole('searchbox').press('Escape');
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-hover').hidden);
  // Reactivating an existing selected page makes it most recent without opening
  // a new tab. Closed selected URLs retain their actual extension-use timestamp.
  await second.getByRole('button', { name: '搜索分组 工作控制台', exact: true }).click();
  await second.getByRole('searchbox').fill('服务管理');
  await second.getByRole('button', { name: '打开单页 服务管理', exact: true }).click();
  await selectedPage.bringToFront();
  await selectedPage.locator('.rail-mark').hover();
  await selectedPage.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-group-tabs .ws-tab').textContent.includes('服务管理'));
  await selectedPage.getByRole('button', { name: '搜索分组 工作控制台', exact: true }).click();
  await selectedPage.getByRole('searchbox').fill('');
  await selectedPage.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-result-title').textContent === '服务管理');
  assert.equal(await selectedPage.locator('.ws-result-detail').first().innerText(), '刚刚');
  const selectedRecord = await worker.evaluate(async origin => (await chrome.tabs.query({})).find(tab => tab.url === origin + '/page-1'), origin);
  await selectedPage.close(); await second.bringToFront();
  await second.locator('.rail-mark').hover();
  await second.getByRole('button', { name: '搜索分组 工作控制台', exact: true }).click();
  await second.getByRole('searchbox').fill('');
  await second.getByRole('button', { name: '打开单页 服务管理', exact: true }).waitFor();
  assert.ok(Number(await second.getByRole('button', { name: '打开单页 服务管理', exact: true }).getAttribute('data-accessed-at')) > 0, 'closed page retains its recorded use time');
  assert.equal(await second.locator('.ws-group-tabs .ws-tab').count(), 1);
  await second.getByRole('searchbox').fill('服务管理');
  await second.getByRole('button', { name: '打开单页 服务管理', exact: true }).click();
  const restored = context.pages().find(p => p.url() === origin + '/page-1') || await context.waitForEvent('page');
  await restored.waitForLoadState(); await restored.locator('#light-drawn-sidebar').waitFor();
  await restored.locator('.rail-mark').hover();
  await restored.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelectorAll('.ws-group-tabs .ws-tab').length === 2);
  await restored.getByRole('button', { name: '搜索分组 工作控制台', exact: true }).click();
  await restored.getByRole('searchbox').fill('构建发布');
  await restored.getByRole('button', { name: '打开单页 构建发布', exact: true }).click();
  await second.bringToFront(); await second.locator('.rail-mark').hover();
  const groupAccessChecks = [];
  // Reproduce the user's crowded rail: search stays focused while accessing
  // groups that would previously be covered by the search popup.
  await worker.evaluate(async origin => {
    for (let group = 0; group < 24; group++) {
      const folder = await chrome.bookmarks.create({ title: `回归分组${group}` });
      for (let page = 0; page < 18; page++) await chrome.bookmarks.create({ parentId: folder.id, title: `分组${group}-页面${page}`, url: `${origin}/regression-${group}-${page}` });
    }
  }, origin);
  await second.getByRole('button', { name: '分组 回归分组23', exact: true }).waitFor();
  const pagesBeforeSearch = (await worker.evaluate(() => chrome.tabs.query({}))).length;
  for (const height of [820, 420, 300]) {
    await second.setViewportSize({ width: 1280, height });
    await second.locator('.rail-mark').hover();
    const treeHeightBeforeSearch = await second.locator('.ws-tree').evaluate(tree => tree.getBoundingClientRect().height);
    await second.getByRole('button', { name: '搜索分组 回归分组12', exact: true }).click();
    await second.getByRole('searchbox').fill('页面17');
    await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelectorAll('.ws-result').length === 1);
    // Keep the search input focused; hover another group without closing it.
    await second.getByRole('button', { name: '分组 回归分组23', exact: true }).hover();
    await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-search').placeholder === 'Search 回归分组23…');
    assert.equal(await second.getByRole('searchbox').inputValue(), '');
    await second.getByRole('searchbox').fill('页面17');
    await second.getByRole('button', { name: '打开单页 分组23-页面17', exact: true }).waitFor();
    const regions = await second.evaluate(() => {
      const shadow = document.querySelector('#light-drawn-sidebar').shadowRoot;
      const tree = shadow.querySelector('.ws-tree').getBoundingClientRect();
      const search = shadow.querySelector('.ws-hover').getBoundingClientRect();
      const groups = [...shadow.querySelectorAll('.ws-group-head')].filter(head => {
        const box = head.getBoundingClientRect(); return box.top >= tree.top && box.bottom <= tree.bottom;
      });
      return { treeTop: tree.top, treeBottom: tree.bottom, treeRight: tree.right, searchLeft: search.left, searchTop: search.top, searchBottom: search.bottom,
        height: innerHeight, visibleGroups: groups.length, groupsReceivePointer: groups.every(head => {
          const box = head.getBoundingClientRect(), hit = shadow.elementFromPoint(box.x + 30, box.y + box.height / 2);
          return head.contains(hit);
        }) };
    });
    assert.ok(regions.treeRight < regions.searchLeft && regions.searchBottom <= height, 'card beside tree, not covering or shrinking it');
    assert.equal(regions.treeBottom - regions.treeTop, treeHeightBeforeSearch, 'search does not reserve tree height');
    assert.ok(regions.visibleGroups > 0 && regions.groupsReceivePointer, 'visible groups can still be hovered/clicked');
    groupAccessChecks.push(regions);
    await second.getByRole('searchbox').fill('');
    await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelectorAll('.ws-result').length === 18);
    const independentScroll = await second.evaluate(() => {
      const shadow = document.querySelector('#light-drawn-sidebar').shadowRoot;
      return { tree: shadow.querySelector('.ws-tree').scrollTop, results: shadow.querySelector('.ws-results').scrollTop };
    });
    await second.locator('.ws-hover').evaluate(async popup => { await Promise.all(popup.getAnimations().map(animation => animation.finished)); });
    // Native wheel at the full test viewport; small synthetic viewports verify
    // the two scroll containers directly (the test browser's input bounds do
    // not reliably follow setViewportSize).
    if (height === 820) {
      await second.locator('.ws-results').hover(); await second.mouse.wheel(0, 600);
    } else await second.locator('.ws-results').evaluate(results => { results.scrollTop = 600; });
    await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-results').scrollTop > 0);
    assert.equal(await second.locator('.ws-tree').evaluate(tree => tree.scrollTop), independentScroll.tree, 'scrolling results does not scroll groups');
    await second.getByRole('searchbox').focus();
    if (height === 820) {
      await second.locator('.ws-tree').hover(); await second.waitForTimeout(500); await second.mouse.wheel(0, -2000);
    } else await second.locator('.ws-tree').evaluate(tree => { tree.scrollTop = 0; });
    await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-tree').scrollTop === 0);
    assert.equal(await second.getByRole('searchbox').evaluate(input => input === input.getRootNode().activeElement), true, 'tree scroll works while search remains focused');
    await second.getByRole('button', { name: '收起悬停搜索' }).click();
    await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-hover').hidden);
  }
  assert.equal((await worker.evaluate(() => chrome.tabs.query({}))).length, pagesBeforeSearch, 'switching/searching groups opens no pages');
  await second.setViewportSize({ width: 1280, height: 820 });
  // Move from rail through the small gap into the card: it stays open and
  // leaves all group headers reachable. Clicks elsewhere are not intercepted.
  await second.getByRole('button', { name: '搜索分组 回归分组12', exact: true }).click();
  const sideCard = await second.locator('.ws-hover').boundingBox();
  await second.mouse.move(263, sideCard.y + sideCard.height / 2);
  await second.mouse.move(sideCard.x + 20, sideCard.y + 20);
  await second.waitForTimeout(350);
  assert.equal(await second.locator('.ws-hover').isVisible(), true);
  assert.equal(await second.locator('#light-drawn-sidebar').evaluate(host => host.getBoundingClientRect().width), 260);
  await second.getByRole('searchbox').fill('页面17');
  await second.getByRole('button', { name: '打开单页 分组12-页面17', exact: true }).waitFor();
  await second.locator('.ws-hover').evaluate(async popup => { await Promise.all(popup.getAnimations().map(animation => animation.finished)); });
  await second.waitForFunction(() => {
    const shadow = document.querySelector('#light-drawn-sidebar').shadowRoot;
    return shadow.querySelector('.ws-search').value === '页面17' && shadow.querySelectorAll('.ws-result').length === 1;
  });
  await second.screenshot({ path: image('drawn-search-groups') });
  await second.locator('main h1').click();
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').shadowRoot.querySelector('.ws-hover').hidden);
  await second.locator('.ws-tree').evaluate(tree => { tree.scrollTop = 0; });
  await second.locator('.rail-mark').hover();
  await second.mouse.move(900, 500);
  await second.waitForFunction(() => {
    const width = document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width;
    return width > 57 && width < 255 || document.documentElement.hasAttribute('data-light-rail-transition');
  });
  await second.locator('.rail-mark').hover();
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 260);
  await second.emulateMedia({ reducedMotion: 'reduce' });
  await second.mouse.move(900, 500);
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 56);
  await second.locator('.rail-mark').hover();
  assert.equal(await second.locator('#light-drawn-sidebar').evaluate(node => node.getBoundingClientRect().width), 260);
  assert.equal(await second.evaluate(() => document.documentElement.getAnimations().length), 0);
  await second.mouse.move(900, 500);
  await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 56);
  await second.emulateMedia({ reducedMotion: 'no-preference' });
  const cdp = await context.newCDPSession(second); await cdp.send('HeapProfiler.collectGarbage');
  const beforeHeap = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
  for (let i = 0; i < 20; i++) { await second.locator('.rail-mark').hover(); await second.mouse.move(900, 500); await second.waitForFunction(() => document.querySelector('#light-drawn-sidebar').getBoundingClientRect().width === 56); }
  await cdp.send('HeapProfiler.collectGarbage');
  const afterHeap = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
  assert.ok(afterHeap - beforeHeap < 2);
  await second.locator('.rail-mark').hover(); await second.getByRole('button', { name: '关闭工作区面板' }).click();
  await second.locator('#light-drawn-sidebar').waitFor({ state: 'detached' });
  assert.equal(await second.evaluate(() => document.documentElement.getBoundingClientRect().left), 0);
  assert.equal(await second.locator('.fixed').evaluate(node => node.getBoundingClientRect().left), 0);
  assert.equal((await control.evaluate(windowId => chrome.runtime.sendMessage({ type: 'drawnStatus', windowId }), tab.windowId)).value.enabled, false);
  // Smoke-test the exact distributed closed-shadow bundle as well as inspectable UI test copy.
  await cp('dist/drawn.js', path.join(extension, 'drawn.js'));
  await control.evaluate(windowId => chrome.runtime.sendMessage({ type: 'drawnEnable', windowId }), tab.windowId);
  await second.locator('#light-drawn-sidebar').waitFor();
  assert.equal(await second.locator('#light-drawn-sidebar').evaluate(node => node.shadowRoot), null);
  await second.mouse.move(800, 500);
  await second.screenshot({ path: image('drawn-compact') });
  await second.locator('#light-drawn-sidebar').hover({ position: { x: 28, y: 18 } });
  await second.waitForFunction(() => document.documentElement.getBoundingClientRect().left === 260);
  await second.mouse.move(900, 500);
  await second.waitForFunction(() => document.documentElement.getBoundingClientRect().left === 56);
  await second.locator('#light-drawn-sidebar').hover({ position: { x: 28, y: 18 } });
  await second.waitForFunction(() => document.documentElement.getBoundingClientRect().left === 260);
  await second.screenshot({ path: image('drawn-workspace') });
  await control.evaluate(windowId => chrome.runtime.sendMessage({ type: 'drawnDisable', windowId }), tab.windowId);
  await second.locator('#light-drawn-sidebar').waitFor({ state: 'detached' });
  await writeFile(`artifacts/drawn-validation-${version}.json`, JSON.stringify({ version, checks: ['56px compact', '260px hover', 'animated intermediate frames with page/fixed navigation synchronized', 'minimal header without brand or instruction', 'soft search entrance and exit', '24 crowded groups remain accessible with search focused', 'right-side top-layer card never covers or shrinks group tree', 'recently visited open and closed pages sorted with real timestamps', 'rail-to-card gap crossing and outside-click dismissal', 'separate tree/results scroll regions at 820/420/300px height', 'group search switches without opening pages', 'reduced-motion respected', 'search does not open group', '2 exact selections -> 2 visible work pages', 'leave -> compact', 'close -> full layout restore', 'distributed closed Shadow DOM'], groupAccessChecks, motionSamples, popupMotion, memory: { before20HoverCyclesHeapMiB: beforeHeap, after20HoverCyclesHeapMiB: afterHeap, note: 'Entire disposable test webpage JS heap, not isolated extension memory or process footprint.' } }, null, 2));
  console.log('自绘验收通过：分组/搜索无重叠，24分组聚焦后可继续切换，3档高度独立滚动，搜索不打开页面，动效/选开/关闭恢复；20次hover堆变化', beforeHeap, afterHeap);
} finally { await context?.close(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
