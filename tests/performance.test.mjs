import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroupLibrary } from '../extension/group-library.mjs';
import { prepareSearch, searchPages } from '../extension/search.mjs';

test('重复搜索复用索引和当前范围候选，新快照不复用旧页面', () => {
  const snapshot = { tree: [{ id: '0', children: [{ id: '1', title: '书签栏', children: [
    { id: 'f', title: '开发', children: [{ id: 'b', title: 'Alpha', url: 'https://example.com/a' }] },
  ] }] }], groups: [], tabs: [], library: [], context: { windowId: 1 } };
  const a = searchPages(snapshot, 'alpha'), b = searchPages(snapshot, 'example');
  assert.equal(a.index, b.index); assert.equal(a.items[0], b.items[0]);
  assert.equal(prepareSearch(snapshot).candidates.length, 1);
  const next = { ...snapshot, tabs: [{ id: 2, windowId: 1, title: 'Alpha', url: 'https://example.com/a' }] };
  assert.equal(searchPages(next).items[0].type, 'tab');
  assert.notEqual(searchPages(next).index, a.index);
});

test('部分采集不删除其他分组关联；重复采集不重读持久化、不重写完整目录', async () => {
  let reads = 0, writes = 0;
  const library = createGroupLibrary({ readLibrary: async () => { reads++; return []; },
    readLibraryLinks: async () => { reads++; return {}; }, writeLibrary: async () => { writes++; },
    writeLibraryLinks: async () => { writes++; }, newId: (() => { let i = 0; return () => String(++i); })() });
  const groups = [{ id: 1, title: '开发', windowId: 1 }, { id: 2, title: '分析', windowId: 1 }];
  const tabs = groups.map(group => ({ id: group.id, groupId: group.id, title: '页面', url: 'https://example.com/' + group.id }));
  const entries = await library.capture(groups, tabs); const initialWrites = writes;
  for (let i = 0; i < 50; i++) await library.capture([groups[0]], [tabs[0]], { partial: true });
  assert.equal(reads, 2); assert.equal(writes, initialWrites);
  assert.equal((await library.target(entries[1].id, 1, groups)).id, 2);
  await library.unbind(1); assert.equal(await library.target(entries[0].id, 1, groups), null);
});

test('同名且同URL的两个同时打开分组不合并；目录模式重复标签只显示一个URL', async () => {
  let next = 0;
  const library = createGroupLibrary({ readLibrary: async () => [], readLibraryLinks: async () => ({}),
    writeLibrary: async () => {}, writeLibraryLinks: async () => {}, newId: () => String(++next) });
  const groups = [{ id: 1, title: '开发', windowId: 1 }, { id: 2, title: '开发', windowId: 1 }];
  const tabs = groups.map(group => ({ id: group.id, groupId: group.id, windowId: 1, title: '同一页', url: 'https://example.com/a' }));
  const entries = await library.capture(groups, tabs); assert.equal(entries.length, 2);
  const data = searchPages({ tree: [], groups, tabs, library: entries, context: { windowId: 1 } }, '', 'l:' + entries[0].id);
  assert.equal(data.total, 1);
});

test('持久化失败后可重试，不能因内存缓存已修改而跳过保存', async () => {
  let attempts = 0;
  const library = createGroupLibrary({ readLibrary: async () => [], readLibraryLinks: async () => ({}),
    writeLibrary: async () => { if (++attempts === 1) throw Error('暂时失败'); },
    writeLibraryLinks: async () => {}, newId: () => 'id' });
  const groups = [{ id: 1, title: '开发' }], tabs = [{ groupId: 1, url: 'https://example.com/a', title: 'a' }];
  await assert.rejects(() => library.capture(groups, tabs), /暂时失败/);
  await library.capture(groups, tabs); assert.equal(attempts, 2);
});

test('后台空闲不扫描，切换标签不采集，旧布局迁移只运行一次且无常驻端口', async () => {
  const events = new Map(), counts = { queries: 0, groupQueries: 0, injection: 0 };
  const event = name => { const listeners = []; const e = { addListener: fn => listeners.push(fn),
    fire: (...args) => listeners.forEach(fn => fn(...args)), listeners }; events.set(name, e); return e; };
  const local = {}, session = {};
  const storage = store => ({ get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async value => Object.assign(store, structuredClone(value)) });
  globalThis.chrome = {
    runtime: { id: 'test', getURL: path => 'chrome-extension://test/' + path,
      onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed'), onConnect: event('connect') },
    tabs: { query: async () => { counts.queries++; return []; }, onActivated: event('activated'),
      onUpdated: event('tabUpdated'), onCreated: event('tabCreated') },
    tabGroups: { query: async () => { counts.groupQueries++; return []; },
      onCreated: event('groupCreated'), onUpdated: event('groupUpdated'), onRemoved: event('groupRemoved') },
    bookmarks: Object.fromEntries(['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered'].map(name => [name, event(name)])),
    storage: { local: storage(local), session: storage(session) },
    permissions: { contains: async () => true }, scripting: { executeScript: async () => { counts.injection++; } },
  };
  await import('../extension/background.mjs');
  await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve));
  assert.equal(local.nativeLayoutMigration, 1);
  const before = { ...counts };
  for (let i = 0; i < 100; i++) events.get('activated').fire({ tabId: i });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(counts, before); assert.equal(events.get('activated').listeners.length, 1); // opted-in rail checks session state only
  assert.equal(events.get('connect').listeners.length, 0);
  events.get('startup').fire(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(counts.injection, 0);
  assert.equal(counts.queries - before.queries, 1); // single metadata scan, not webpage injection
  delete globalThis.chrome;
});
