import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookmarkManager } from '../extension/bookmark-manager.mjs';
import { workspaceModel } from '../extension/workspaces.mjs';
function fixture() {
  let nextId = 20, styles = {}, folders = {}, bindings = {};
  const root = { id: '0', children: [{ id: '1', title: '书签栏', parentId: '0', children: [{ id: 'a', title: '开发', parentId: '1', index: 0, children: [{ id: 'p', title: 'Alpha', url: 'https://example.com/a', parentId: 'a', index: 0 }] }, { id: 'b', title: '运维', parentId: '1', index: 1, children: [] }] }] };
  const calls = [], find = (id, node = root) => node.id === id ? node : node.children?.map(child => find(id, child)).find(Boolean);
  const reindex = parent => parent.children.forEach((node, i) => { node.index = i; node.parentId = parent.id; });
  const api = { tree: async () => [root], bookmarkSubtree: async id => find(id), createBookmark: async data => { calls.push(['create', data]); const parent = find(data.parentId), node = { ...data, id: String(nextId++), ...(!data.url ? { children: [] } : {}) }; parent.children.splice(data.index ?? parent.children.length, 0, node); reindex(parent); return node; },
    updateBookmark: async (id, data) => { calls.push(['update', id, data]); Object.assign(find(id), data); return find(id); },
    moveBookmark: async (id, data) => { const node = find(id), parent = find(node.parentId); parent.children.splice(node.index, 1); reindex(parent); const target = find(data.parentId); target.children.splice(data.index ?? target.children.length, 0, node); reindex(target); calls.push(['move', id, data]); return node; },
    removeBookmarkTree: async id => { const n = find(id), p = find(n.parentId); p.children.splice(n.index, 1); reindex(p); calls.push(['delete-tree', id]); },
    removeBookmark: async id => { const n = find(id), p = find(n.parentId); p.children.splice(n.index, 1); reindex(p); calls.push(['delete', id]); },
    readLibraryFolders: async () => folders, writeLibraryFolders: async value => { folders = value; },
    readGroupStyles: async () => styles, writeGroupStyles: async value => { styles = value; },
    bindings: async () => bindings, saveBindings: async value => { bindings = value; }, updateGroup: async (id, value) => calls.push(['group-title', id, value]),
  };
  const snapshot = () => ({ tree: [root], context: { windowId: 7, tabId: 10 }, groups: [{ id: 5, windowId: 7, title: '开发' }], tabs: [{ id: 10, windowId: 7, groupId: 5, url: 'https://example.com/a', title: 'Alpha' }], library: [{ id: 'lib', title: '开发', pages: [{ id: 'l', title: 'Alpha', url: 'https://example.com/a' }] }], libraryLinks: { 5: 'lib' }, folderGroups: bindings, libraryFolders: folders, groupStyles: styles, workspacePages: [{ scope: 'f:a', tabId: 10 }] });
  const manager = createBookmarkManager(api), group = async payload => { const s = snapshot(); return manager.group(payload, s, workspaceModel(s)); }, page = async payload => { const s = snapshot(); return manager.page(payload, s, workspaceModel(s)); };
  return { api, snapshot, manager, group, page, calls, find };
}
test('分组重命名同步书签与唯一当前原生组，子目录/复制保留内容且不打开标签', async () => {
  const f = fixture(); await f.group({ action: 'rename', scope: 'f:a', title: '开发新名' }); assert.equal(f.find('a').title, '开发新名');
  assert.ok(f.calls.some(c => c[0] === 'group-title'));
  const child = await f.group({ action: 'create-child', scope: 'f:a', title: '空子组' }); assert.equal(f.find(child.id).parentId, 'a');
  assert.ok(workspaceModel(f.snapshot()).byScope.has('f:' + child.id));
  const copy = await f.group({ action: 'duplicate', scope: 'f:a', title: '开发副本' }); assert.equal(f.find(copy.id).children[0].url, 'https://example.com/a');
  assert.equal(f.snapshot().tabs.length, 1);
});
test('移动排序只改精确目录，禁止系统根、循环和隐身变更', async () => {
  const f = fixture(); await f.group({ action: 'reorder', scope: 'f:b', beforeId: 'a' }); assert.equal(f.find('b').index, 0);
  const child = await f.group({ action: 'create-child', scope: 'f:a', title: '内层' });
  await assert.rejects(f.group({ action: 'move', scope: 'f:a', parentId: child.id }), /自身/);
  await f.group({ action: 'move', scope: 'f:a', parentId: 'b' }); assert.equal(f.find('a').parentId, 'b');
  await assert.rejects(f.group({ action: 'move', scope: 'f:b', parentId: '0' }), /根目录/);
  await assert.rejects(f.group({ action: 'delete', scope: 'f:1' }));
  const s = f.snapshot(); s.context.incognito = true; await assert.rejects(f.manager.group({ action: 'create-root', title: '隐身' }, s, workspaceModel(s)), /隐身/);
});
test('删除书签目录不关闭已有标签，来源映射保留不会复活本机库入口', async () => {
  const f = fixture(); await f.group({ action: 'delete', scope: 'f:a' }); assert.equal(f.find('a'), undefined); assert.equal(f.snapshot().tabs.length, 1);
  assert.equal(workspaceModel(f.snapshot()).byScope.has('l:lib'), false);
  assert.deepEqual(f.calls.filter(c => c[0].includes('delete')), [['delete-tree', 'a']]);
});
test('图标只存有限本机样式、复制链接去重；书签页面改名/移动/删除不关闭tab', async () => {
  const f = fixture(); await f.group({ action: 'icon', scope: 'f:a', icon: 'database', color: 'blue' }); assert.equal(workspaceModel(f.snapshot()).byScope.get('f:a').style.icon, 'database');
  assert.equal((await f.group({ action: 'copy-links', scope: 'f:a' })).text, 'https://example.com/a');
  await f.page({ action: 'rename', type: 'bookmark', id: 'p', title: '新书签' }); assert.equal(f.find('p').title, '新书签');
  await f.page({ action: 'move', type: 'tab', id: 10, scope: 'f:a', parentId: 'b' }); assert.equal(f.find('p').parentId, 'b');
  await f.page({ action: 'delete', type: 'bookmark', id: 'p' }); assert.equal(f.snapshot().tabs.length, 1);
});
