import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../extension/service.mjs';
const context = { windowId: 7, tabId: 1, incognito: false };
function fixture(tabs = [], url = 'https://example.com/ticket?id=1#detail') {
  const calls = [], nodes = new Map([['a', { id: 'a', url }], ['b', { id: 'b', url }]]);
  let preferences = {};
  const service = createService({
    tree: async () => [], tabs: async () => tabs, bookmark: async id => nodes.get(id),
    preferences: async () => preferences, savePreferences: async value => { preferences = value; },
    activate: async id => calls.push(['activate', id]), focus: async id => calls.push(['focus', id]),
    create: async (url, windowId) => {
      await new Promise(resolve => setTimeout(resolve, 5));
      const tab = { id: 50, url, windowId }; tabs.push(tab); calls.push(['create', url, windowId]); return tab;
    },
  });
  return { service, calls, nodes };
}

test('已有页面在当前或其他窗口激活，只有跨窗口才切窗口', async () => {
  const url = 'https://example.com/ticket?id=1#detail';
  const local = fixture([{ id: 3, windowId: 7, url }]);
  assert.equal((await local.service.open('a', context)).reused, true);
  assert.deepEqual(local.calls, [['activate', 3]]);
  const remote = fixture([{ id: 4, windowId: 8, url }]);
  await remote.service.open('a', context);
  assert.deepEqual(remote.calls, [['activate', 4], ['focus', 8]]);
});

test('不同收藏指向同一个URL，并发20次只创建一个页面', async () => {
  const { service, calls } = fixture();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => service.open(i % 2 ? 'a' : 'b', context)));
  assert.equal(calls.filter(call => call[0] === 'create').length, 1);
  assert.equal(new Set(results.map(result => result.tabId)).size, 1);
  await service.open('a', context);
  assert.equal(calls.filter(call => call[0] === 'create').length, 1);
});

test('只打开指定收藏，其他工单参数不同不复用，拒绝被删除和非网页收藏', async () => {
  const f = fixture([{ id: 1, windowId: 7, url: 'https://example.com/ticket?id=2#detail' }]);
  const result = await f.service.open('a', context);
  assert.equal(result.reused, false);
  assert.deepEqual(f.calls[0], ['create', 'https://example.com/ticket?id=1#detail', 7]);
  f.nodes.delete('a');
  await assert.rejects(() => f.service.open('a', context), /HTTP/);
  f.nodes.set('a', { url: 'javascript:alert(1)' });
  await assert.rejects(() => f.service.open('a', context), /HTTP/);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
});

test('并发设置更新保留彼此的字段，snapshot隔离隐身标签', async () => {
  const { service } = fixture([{ id: 1, incognito: true }, { id: 2, incognito: false }]);
  await Promise.all([service.configure({ theme: 'dark' }), service.configure({ width: 310 })]);
  const snapshot = await service.snapshot(context);
  assert.equal(snapshot.settings.theme, 'dark'); assert.equal(snapshot.settings.width, 310);
  assert.deepEqual(snapshot.tabs.map(tab => tab.id), [2]);
});

test('最近记录读取或写入失败不阻断开页/搜索，成功调用可恢复', async () => {
  let fail = true, saved = [], creates = 0;
  const tabs = [{ id: 1, url: 'https://example.com/a', windowId: 7, incognito: false }];
  const service = createService({ tree: async () => [], tabs: async () => tabs, preferences: async () => ({}),
    activate: async () => {}, bookmark: async () => ({ id: 'b', url: 'https://example.com/a' }),
    readRecentPages: async () => { if (fail) throw Error('读取失败'); return saved; },
    writeRecentPages: async records => { if (fail) throw Error('写入失败'); saved = records; },
    create: async () => { creates++; } });
  assert.equal((await service.open('b', context)).reused, true);
  assert.deepEqual((await service.snapshot(context)).recentPages, []);
  fail = false; await service.open('b', context);
  assert.equal((await service.snapshot(context)).recentPages.length, 1); assert.equal(creates, 0);
});
