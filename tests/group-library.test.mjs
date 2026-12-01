import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroupLibrary } from '../extension/group-library.mjs';
import { createService } from '../extension/service.mjs';
import { searchPages } from '../extension/search.mjs';
function fixture() {
  let entries = [], links = {}, next = 0, tabs = [], groups = [], nextTab = 0, nextGroup = 1;
  const calls = [];
  const api = {
    readLibrary: async () => structuredClone(entries), writeLibrary: async value => { entries = structuredClone(value); },
    readLibraryLinks: async () => ({ ...links }), writeLibraryLinks: async value => { links = { ...value }; }, newId: () => 'id-' + ++next,
    tabs: async () => tabs, groups: async () => groups, tree: async () => [], preferences: async () => ({}),
    usesNativeLayout: async () => true, activate: async id => { calls.push(['activate', id]); }, focus: async () => {},
    create: async (url, windowId) => { const tab = { id: ++nextTab, url, windowId, groupId: -1 }; tabs.push(tab); calls.push(['create', url]); return tab; },
    group: async (tabId, groupId) => {
      if (groupId === undefined) { groupId = nextGroup++; groups.push({ id: groupId, title: '', windowId: 1 }); }
      tabs.find(tab => tab.id === tabId).groupId = groupId; return groupId;
    },
    nameGroup: async (id, title, color) => Object.assign(groups.find(group => group.id === id), { title, color }),
    bookmark: async () => null,
  };
  return { api, library: createGroupLibrary(api), calls, setLive: (t, g) => { tabs = t; groups = g; }, read: () => ({ entries, links, tabs, groups }) };
}
const pages = Array.from({ length: 10 }, (_, i) => ({ id: 100 + i, windowId: 1, groupId: 8, title: '页面' + i, url: 'https://example.com/' + i }));
const group = { id: 8, title: '开发', color: 'blue', windowId: 1 };
test('本机目录只记录已知分组，关闭后保留，重复采集幂等，隐身及共享页不采集', async () => {
  const f = fixture(); await f.library.capture([group], pages); const first = f.read().entries[0];
  assert.equal(first.pages.length, 10); await f.library.capture([group], pages); assert.equal(f.read().entries.length, 1);
  await f.library.capture([], []); assert.equal(f.read().entries[0].pages.length, 10); assert.deepEqual(f.read().links, {});
  await f.library.capture([{ ...group, shared: true }], pages); assert.equal(f.read().entries.length, 1);
  await f.library.capture([group], pages.map(tab => ({ ...tab, incognito: true }))); assert.equal(f.read().entries.length, 1);
});
test('同名不同分组不误绑，会话ID回收且URL无交集建立独立目录', async () => {
  const f = fixture(); await f.library.capture([group], pages); await f.library.capture([], []);
  await f.library.capture([group], [{ ...pages[0], url: 'https://other.example.com/' }]);
  assert.equal(f.read().entries.length, 2);
});
test('目录有10页，勾选2页只创建2页，不恢复整组；重复打开复用已有页', async () => {
  const f = fixture(); await f.library.capture([group], pages); const entry = f.read().entries[0];
  await f.library.capture([], []);
  const service = createService(f.api), context = { windowId: 1, incognito: false };
  const selected = [entry.pages[1], entry.pages[4]].map(page => ({ type: 'library', id: page.id, libraryId: entry.id }));
  const result = await service.openMany(selected, context);
  assert.equal(result.opened, 2); assert.equal(f.read().tabs.length, 2); assert.equal(f.read().groups.length, 1);
  assert.equal(f.read().groups[0].color, 'blue'); assert.equal(f.calls.filter(call => call[0] === 'activate').length, 1);
  assert.equal((await service.openMany(selected, context)).opened, 0); assert.equal(f.read().tabs.length, 2);
  await assert.rejects(() => service.openMany(Array(21).fill(selected[0]), context), /20/);
  await assert.rejects(() => service.openMany([null], context), /无效/);
});
test('关闭目录可搜索，已打开页面复用；未知目录和隐身模式不泄漏', () => {
  const entry = { id: 'lib', title: '开发', color: 'blue', pages: pages.map((p, i) => ({ id: 'p' + i, url: p.url, title: p.title })) };
  const snapshot = { tree: [], library: [entry], groups: [], tabs: [pages[0]], context: { windowId: 1, incognito: false } };
  const data = searchPages(snapshot, '', 'l:lib'); assert.equal(data.total, 10); assert.equal(data.items[0].type, 'tab');
  assert.equal(searchPages(snapshot, '页面4', 'l:lib').items[0].type, 'library');
  assert.equal(searchPages(snapshot, '', 'l:missing').total, 0);
  assert.equal(searchPages({ ...snapshot, context: { incognito: true } }, '', 'l:lib').total, 0);
});
