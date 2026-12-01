import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecentPages, formatRecentAge } from '../extension/recent-pages.mjs';
import { workspaceModel, searchWorkspace } from '../extension/workspaces.mjs';

test('最近页真实时间持久化，关闭后仍可排序，拒绝隐身与非网页', async () => {
  let records = [], now = 1000, reads = 0;
  const api = { now: () => now, readRecentPages: async () => { reads++; return records; }, writeRecentPages: async value => { records = structuredClone(value); } };
  const recent = createRecentPages(api);
  await recent.remember({ url: 'https://example.com/a' }); now = 2000;
  await recent.remember({ url: 'https://example.com/b' }); now = 3000;
  await recent.remember({ url: 'https://example.com/a' });
  await recent.remember({ url: 'https://example.com/private', incognito: true });
  await recent.remember({ url: 'chrome://newtab/' });
  assert.deepEqual((await recent.entries()).map(record => record.url), ['https://example.com/a', 'https://example.com/b']);
  assert.equal(reads, 1); assert.equal(records[0].accessedAt, 3000);
  const next = createRecentPages(api); assert.equal((await next.entries())[0].accessedAt, 3000);
});

test('最近记录上限1000且失败可重试，不让存储错误丢记录', async () => {
  let tries = 0, saved, now = 2000;
  const recent = createRecentPages({ now: () => now, readRecentPages: async () => Array.from({ length: 1000 }, (_, i) => ({ url: `https://example.com/${i}`, accessedAt: i + 1 })),
    writeRecentPages: async records => { if (++tries === 1) throw Error('写入失败'); saved = structuredClone(records); } });
  await assert.rejects(recent.remember({ url: 'https://example.com/new' }));
  await recent.remember({ url: 'https://example.com/new' });
  assert.equal(saved.length, 1000); assert.equal(saved[0].url, 'https://example.com/new');
  assert.equal(saved.some(record => record.url === 'https://example.com/0'), false);
});

test('搜索和组内页最近优先但固定页不重排；靠后最近项进入80结果', () => {
  const pages = Array.from({ length: 100 }, (_, i) => ({ id: `b${i}`, title: `页面${i}`, url: `https://example.com/${i}` }));
  const snapshot = { tree: [{ id: '0', children: [{ id: '1', children: [{ id: 'f', title: '开发', children: pages }] }] }],
    context: { windowId: 1 }, library: [], groups: [], tabs: [{ id: 1, url: pages[0].url, windowId: 1, groupId: -1, lastAccessed: 50 },
      { id: 2, url: pages[1].url, windowId: 1, groupId: -1, lastAccessed: 100 }, { id: 3, url: 'https://pin.example/', windowId: 1, pinned: true, lastAccessed: 200 }],
    workspacePages: [{ scope: 'f:f', tabId: 1 }, { scope: 'f:f', tabId: 2 }], recentPages: [{ url: pages[99].url, accessedAt: 300 }] };
  const model = workspaceModel(snapshot), entry = model.byScope.get('f:f');
  assert.deepEqual(entry.tabs.map(tab => tab.id), [2, 1]); assert.deepEqual(model.pinned.map(tab => tab.id), [3]);
  const results = searchWorkspace(snapshot, entry);
  assert.equal(results.length, 80); assert.equal(results[0].url, pages[99].url); assert.equal(results[1].id, 2);
  assert.equal(searchWorkspace(snapshot, entry, '页面88')[0].url, pages[88].url);
});

test('最近时间使用真实间隔，未知不伪造，未来时间显示刚刚', () => {
  assert.equal(formatRecentAge(0, 1000), '暂无记录');
  assert.equal(formatRecentAge(2000, 1000), '刚刚');
  assert.equal(formatRecentAge(1000, 301000), '5分钟前');
  assert.equal(formatRecentAge(1000, 604801000), '1周前');
});
