import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, searchBookmarks, matchingTab, sanitizeSettings, isPageUrl } from '../extension/core.mjs';
import { tree } from './fixtures.mjs';

test('Chrome书签栏根目录按原始顺序读取，其他书签按设置显示', () => {
  const index = buildIndex(tree);
  assert.deepEqual(index.children.map(node => node.id), ['work', 'dev', 'inspiration', 'life']);
  assert.equal(index.visibleIds.has('other'), false);
  assert.equal(buildIndex(tree, true).visibleIds.has('other'), true);
  const modern = structuredClone(tree);
  modern[0].children.push({ id: 'account', title: '账户书签', folderType: 'bookmarks-bar', children: [{ id: 'synced', title: '已同步', url: 'https://example.com/' }] });
  assert.equal(buildIndex(modern).visibleIds.has('synced'), true);
});

test('文件夹搜索包含子目录，支持中文、空格、多词、网址和全角输入', () => {
  const index = buildIndex(tree);
  assert.deepEqual(searchBookmarks(index, '产品', 'work').results.map(node => node.id), ['design']);
  assert.equal(searchBookmarks(index, '产品', 'dev').total, 0);
  assert.equal(searchBookmarks(index, 'Ｗｅｂ 文档', 'dev').results[0].id, 'mdn');
  assert.equal(searchBookmarks(index, 'github.com', 'dev').results[0].id, 'github');
  assert.equal(searchBookmarks(index, '  工单   1001 ', 'dev').results[0].id, 'issue-a');
  assert.equal(searchBookmarks(index, '', 'deleted').total, 0);
  assert.equal(searchBookmarks(index, '', '2').total, 0);
});

test('页面复用区分查询参数、hash和隐身模式，优先当前窗口', () => {
  const url = 'https://example.com/ticket?id=1001#detail';
  const tabs = [{ id: 1, windowId: 8, url }, { id: 2, windowId: 3, pendingUrl: url },
    { id: 3, windowId: 3, active: true, url }, { id: 4, windowId: 3, url, incognito: true }];
  assert.equal(matchingTab(tabs, url, { windowId: 3 }).id, 3);
  assert.equal(matchingTab(tabs, url, { windowId: 3, tabId: 2 }).id, 2);
  assert.equal(matchingTab(tabs, url, { incognito: true }).id, 4);
  assert.equal(matchingTab(tabs, url.replace('1001', '1002')), null);
  assert.equal(matchingTab(tabs, url.replace('detail', 'logs')), null);
  for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'chrome://settings', 'file:///tmp/a', 'bad']) assert.equal(isPageUrl(url), false);
});

test('设置过滤未知字段、异常值和重复ID，限制宽度和固定数量', () => {
  const settings = sanitizeSettings({ theme: 'invalid', width: 'bad', hover: 9, secret: 'drop' },
    { width: 900, theme: 'dark', pinnedIds: ['a', 'a', 1, null, ...Array.from({ length: 20 }, (_, i) => String(i))] });
  assert.equal(settings.width, 340); assert.equal(settings.theme, 'dark');
  assert.equal(settings.hover, true); assert.equal(settings.secret, undefined);
  assert.equal(settings.pinnedIds.length, 12); assert.equal(settings.pinnedIds[0], 'a');
  assert.equal(sanitizeSettings(null, null).width, 280);
});
