import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../extension/service.mjs';
import { cleanFavorites, favoriteDisplayModel } from '../extension/favorites.mjs';
function fixture() {
  let nextId = 30, nextGroup = 20;
  const state = { favorites: {}, undo: {}, groupStyles: {}, libraryFolders: {}, bindings: { '7:a': 5 }, workspace: [{ scope: 'f:a', tabId: 1 }, { scope: 'f:a', tabId: 2 }], aliases: {}, orders: {} };
  const root = { id: '0', children: [{ id: '1', title: '书签栏', parentId: '0', children: [{ id: 'a', parentId: '1', title: '开发', index: 0, children: [{ id: 'p', parentId: 'a', index: 0, title: 'Alpha', url: 'https://example.com/a' }, { id: 'q', parentId: 'a', index: 1, title: 'Beta', url: 'https://example.com/b' }] }, { id: 'b', parentId: '1', index: 1, title: '运维', children: [] }] }] };
  const find = (id, node = root) => node.id === id ? node : node.children?.map(child => find(id, child)).find(Boolean), reindex = parent => parent.children.forEach((node, index) => { node.index = index; node.parentId = parent.id; });
  const tabs = [{ id: 1, index: 0, windowId: 7, groupId: 5, title: 'Alpha', url: 'https://example.com/a', lastAccessed: 20 }, { id: 2, index: 1, windowId: 7, groupId: 5, title: 'Beta', url: 'https://example.com/b', lastAccessed: 10 }, { id: 9, index: 0, windowId: 9, groupId: -1, url: 'https://remote.example/' }];
  const groups = [{ id: 5, windowId: 7, title: '开发', color: 'blue' }], calls = [];
  const api = {
    tree: async () => structuredClone([root]), tabs: async () => structuredClone(tabs), groups: async () => structuredClone(groups), preferences: async () => ({}),
    bookmark: async id => structuredClone(find(id)), bookmarkSubtree: async id => structuredClone(find(id)),
    createBookmark: async data => { const parent = find(data.parentId), node = { ...data, id: String(nextId++), ...(!data.url ? { children: [] } : {}) }; parent.children.splice(data.index ?? parent.children.length, 0, node); reindex(parent); calls.push('bookmark-create'); return structuredClone(node); },
    updateBookmark: async (id, data) => { Object.assign(find(id), data); return structuredClone(find(id)); },
    moveBookmark: async (id, data) => { const node = find(id), parent = find(node.parentId); parent.children.splice(node.index, 1); reindex(parent); const target = find(data.parentId); target.children.splice(data.index ?? target.children.length, 0, node); reindex(target); return structuredClone(node); },
    removeBookmark: async id => { const node = find(id), parent = find(node.parentId); parent.children.splice(node.index, 1); reindex(parent); },
    removeBookmarkTree: async id => { const node = find(id), parent = find(node.parentId); parent.children.splice(node.index, 1); reindex(parent); },
    group: async (id, target) => { const tab = tabs.find(tab => tab.id === id), old = tab.groupId; const groupId = target ?? nextGroup++; tab.groupId = groupId; if (!groups.some(group => group.id === groupId)) groups.push({ id: groupId, windowId: tab.windowId, title: '' }); if (!tabs.some(tab => tab.groupId === old)) { const index = groups.findIndex(group => group.id === old); if (index >= 0) groups.splice(index, 1); } return groupId; },
    nameGroup: async (id, title, color) => Object.assign(groups.find(group => group.id === id), { title, color }), updateGroup: async (id, data) => Object.assign(groups.find(group => group.id === id), data),
    ungroup: async id => { tabs.find(tab => tab.id === id).groupId = -1; }, pin: async (id, pinned) => { tabs.find(tab => tab.id === id).pinned = pinned; }, move: async (id, index) => { tabs.find(tab => tab.id === id).index = index; },
    activate: async id => { tabs.forEach(tab => { if (tab.windowId === 7) tab.active = tab.id === id; }); calls.push('activate'); }, focus: async () => {},
    create: async (url, windowId) => { const tab = { id: nextId++, url, title: url, windowId, index: tabs.length, groupId: -1 }; tabs.push(tab); calls.push('tab-create'); return structuredClone(tab); },
    remove: async id => tabs.splice(tabs.findIndex(tab => tab.id === id), 1),
    readUndo: async windowId => structuredClone(state.undo[windowId] || []), writeUndo: async (windowId, entries) => { state.undo[windowId] = structuredClone(entries); },
  };
  for (const [read, write, key] of [['readFavorites', 'writeFavorites', 'favorites'], ['readWorkspace', 'writeWorkspace', 'workspace'], ['readGroupStyles', 'writeGroupStyles', 'groupStyles'], ['readLibraryFolders', 'writeLibraryFolders', 'libraryFolders'], ['bindings', 'saveBindings', 'bindings'], ['readTabAliases', 'writeTabAliases', 'aliases'], ['readTabOrders', 'writeTabOrders', 'orders']]) {
    api[read] = async () => structuredClone(state[key]); api[write] = async value => { state[key] = structuredClone(value); };
  }
  return { service: createService(api), api, state, tabs, groups, find, calls, context: { windowId: 7, tabId: 1 } };
}
test('常用入口独立保存，添加不打开，关闭后点选才开且复用，最多12个', async () => {
  const f = fixture(); await f.service.favoriteAction({ action: 'add', tabId: 1 }, f.context); assert.equal(f.calls.includes('tab-create'), false);
  await f.service.openFavorite('https://example.com/a', f.context); assert.equal(f.calls.includes('tab-create'), false);
  await f.service.tabAction({ action: 'close', tabId: 1 }, f.context); assert.equal((await f.service.snapshot(f.context)).favorites.length, 1);
  await f.service.openFavorite('https://example.com/a', f.context); assert.equal(f.calls.filter(value => value === 'tab-create').length, 1);
  await f.service.favoriteAction({ action: 'remove', url: 'https://example.com/a' }, f.context); assert.equal(f.tabs.some(tab => tab.url === 'https://example.com/a'), true);
  assert.equal(cleanFavorites({ items: Array.from({ length: 30 }, (_, i) => ({ url: 'https://example.com/' + i })) }).length, 12);
  assert.equal(cleanFavorites({ items: [{ url: 'javascript:alert(1)' }, { url: 'https://example.com/a' }, { url: 'https://example.com/a' }] }).length, 1);
});
test('初始化不再复制Chrome固定页，也不清理已有常用入口', async () => {
  const f = fixture(); f.tabs[0].pinned = true;
  await f.service.favoriteAction({ action: 'initialize' }, f.context);
  assert.deepEqual(f.state.favorites, { initialized: true, items: [] });
  assert.equal(f.tabs.length, 3); assert.equal(f.calls.includes('tab-create'), false);
  const g = fixture(); g.tabs[0].pinned = true;
  g.state.favorites = { items: [{ url: 'https://saved.example/task', title: '旧入口' }] };
  await g.service.favoriteAction({ action: 'initialize' }, g.context);
  assert.equal(g.state.favorites.items.length, 1); assert.equal(g.state.favorites.items[0].title, '旧入口');
});
test('固定页与常用入口仅精确URL展示去重，兼容pending并且不修改数据', () => {
  const snapshot = { context: { windowId: 7 }, favorites: [
    { url: 'https://EXAMPLE.com/a', title: 'Alpha' }, { url: 'https://example.com/b', title: 'Beta' }, { url: 'https://example.com/c', title: 'Gamma' }
  ], tabs: [
    { id: 1, windowId: 7, pinned: true, url: 'https://example.com/a' },
    { id: 2, windowId: 7, pinned: true, url: 'https://example.com/login', pendingUrl: 'https://example.com/b' },
    { id: 3, windowId: 9, pinned: true, url: 'https://example.com/c' },
  ] };
  const before = structuredClone(snapshot);
  assert.deepEqual(favoriteDisplayModel(snapshot).map(item => item.title), ['Gamma']);
  assert.deepEqual(snapshot, before);
});
test('同favicon同标题的不同路径、参数和hash仍保留，导航后旧链接只归保存入口', () => {
  const snapshot = { context: { windowId: 7 }, favorites: [
    { url: 'https://example.com/task?mode=a', title: '同名' }, { url: 'https://example.com/task?mode=b', title: '同名' },
    { url: 'https://example.com/ui/#first', title: '同名' }, { url: 'https://example.com/task', title: '同名' },
  ], tabs: [{ id: 1, windowId: 7, pinned: true, url: 'https://example.com/task?mode=a' }] };
  assert.equal(favoriteDisplayModel(snapshot).length, 3);
  snapshot.tabs[0].url = 'https://example.com/login?next=task';
  assert.equal(favoriteDisplayModel(snapshot).length, 4);
  snapshot.tabs[0].pinned = false; assert.equal(favoriteDisplayModel(snapshot).length, 4);
});
test('隐身上下文不显示普通常用入口，普通窗口不被隐身固定页误隐藏', () => {
  const snapshot = { context: { windowId: 7 }, favorites: [{ url: 'https://example.com/a', title: 'A' }],
    tabs: [{ id: 1, windowId: 7, pinned: true, incognito: true, url: 'https://example.com/a' }] };
  assert.equal(favoriteDisplayModel(snapshot).length, 1);
  snapshot.context.incognito = true; assert.deepEqual(favoriteDisplayModel(snapshot), []);
});
test('分组改名、删除子树与复制可撤销；恢复目录映射新ID而不关网页', async () => {
  const f = fixture(); await f.service.groupAction({ action: 'rename', scope: 'f:a', title: '研发' }, f.context);
  await f.service.undoAction(f.context); assert.equal(f.find('a').title, '开发'); assert.equal(f.groups[0].title, '开发');
  await f.service.groupAction({ action: 'duplicate', scope: 'f:a', title: '副本' }, f.context); await f.service.undoAction(f.context); assert.equal(f.find('1').children.length, 2);
  f.state.libraryFolders.lib = 'a'; await f.service.groupAction({ action: 'delete', scope: 'f:a' }, f.context); assert.equal(f.find('a'), undefined);
  await f.service.undoAction(f.context); const restored = f.find('1').children.find(node => node.title === '开发'); assert.equal(restored.children.length, 2); assert.equal(f.state.libraryFolders.lib, restored.id); assert.equal(f.state.workspace[0].scope, 'f:' + restored.id); assert.equal(f.tabs.length, 3);
});
test('撤销先校验冲突，不覆盖外部改名；会话历史最多20条', async () => {
  const f = fixture(); await f.service.groupAction({ action: 'rename', scope: 'f:a', title: '研发' }, f.context); await f.api.updateBookmark('a', { title: '外部修改' });
  await assert.rejects(f.service.undoAction(f.context), /其他操作/); assert.equal(f.groups[0].title, '研发'); assert.equal(f.find('a').title, '外部修改');
  for (let i = 0; i < 25; i++) await f.service.favoriteAction({ action: i === 0 ? 'add' : 'rename', tabId: 1, url: 'https://example.com/a', title: '入口' + i }, f.context);
  assert.equal(f.state.undo[7].length, 20); assert.ok(JSON.stringify(f.state.undo[7]).length < 512000);
});
test('多选移组同步精确书签，撤销恢复两页及已消失原生组；跨窗拒绝写入', async () => {
  const f = fixture(); await f.service.bulkAction({ action: 'move', tabIds: [1, 2], scope: 'f:b' }, f.context);
  assert.equal(f.find('b').children.length, 2); assert.equal(f.find('a').children.length, 0); assert.equal(f.state.undo[7].length, 1);
  await f.service.undoAction(f.context); assert.equal(f.find('a').children.length, 2); assert.equal(f.find('b').children.length, 0); assert.equal(f.tabs[0].groupId, f.tabs[1].groupId); assert.equal(f.groups.find(group => group.id === f.tabs[0].groupId).title, '开发');
  const before = f.calls.length; await assert.rejects(f.service.bulkAction({ action: 'move', tabIds: [1, 9], scope: 'f:b' }, f.context)); assert.equal(f.calls.length, before);
});
test('撤销保留无关新增工作页记录，失败前置检查不留下部分书签变更', async () => {
  const f = fixture(); await f.service.tabAction({ action: 'rename', tabId: 1, title: '控制台' }, f.context);
  f.state.workspace.push({ scope: 'f:b', tabId: 9 }); await f.service.undoAction(f.context); assert.equal(f.state.workspace.some(record => record.tabId === 9), true);
  f.find('a').children.push({ id: 'r', index: 2, parentId: 'a', title: '同URL副本', url: 'https://example.com/a' });
  await assert.rejects(f.service.bulkAction({ action: 'move', tabIds: [1, 2], scope: 'f:b' }, f.context), /多个书签/); assert.equal(f.find('b').children.length, 0);
});
test('删除后连续撤销仍能恢复旧改名与目录身份', async () => {
  const f = fixture(); await f.service.groupAction({ action: 'rename', scope: 'f:a', title: '研发' }, f.context);
  await f.service.groupAction({ action: 'delete', scope: 'f:a' }, f.context); await f.service.undoAction(f.context);
  const restored = f.find('1').children.find(node => node.title === '研发'); assert.ok(restored);
  await f.service.undoAction(f.context); assert.equal(f.find(restored.id).title, '开发');
});
test('批量保存包含非网页时在创建目录前拒绝', async () => {
  const f = fixture(); f.tabs[1].url = 'chrome://settings/';
  await assert.rejects(f.service.bulkAction({ action: 'save-folder', tabIds: [1, 2], title: '不应创建' }, f.context));
  assert.equal(f.find('1').children.some(node => node.title === '不应创建'), false);
});
test('撤销存储短暂失败不会重复登记同一已执行操作', async () => {
  const f = fixture(), write = f.api.writeUndo; let attempts = 0;
  f.api.writeUndo = async (...args) => { if (++attempts === 1) throw Error('模拟存储失败'); return write(...args); };
  const service = createService(f.api);
  await service.favoriteAction({ action: 'add', tabId: 1 }, f.context).catch(() => {});
  await service.undoAction(f.context);
  assert.deepEqual(f.state.favorites, {});
  assert.equal(f.state.undo[7].length, 0);
});
test('目录删除恢复后可以连续撤销旧图标元数据', async () => {
  const f = fixture(); await f.service.groupAction({ action: 'icon', scope: 'f:a', icon: 'database', color: 'blue' }, f.context);
  await f.service.groupAction({ action: 'delete', scope: 'f:a' }, f.context); await f.service.undoAction(f.context);
  const restored = f.find('1').children.find(node => node.title === '开发'); assert.ok(restored);
  await f.service.undoAction(f.context); assert.equal(f.state.groupStyles['f:' + restored.id], undefined);
});
test('常用入口撤销忽略对象字段顺序但保留列表顺序', async () => {
  const f = fixture(); await f.service.favoriteAction({ action: 'add', tabId: 1 }, f.context); await f.service.favoriteAction({ action: 'add', tabId: 2 }, f.context);
  await f.service.favoriteAction({ action: 'reorder', url: 'https://example.com/b', beforeUrl: 'https://example.com/a' }, f.context);
  f.state.favorites.items = f.state.favorites.items.map(({ url, title }) => ({ title, url }));
  await f.service.undoAction(f.context); assert.deepEqual(f.state.favorites.items.map(item => item.url), ['https://example.com/a', 'https://example.com/b']);
});
test('模拟Chrome固定动作离组后撤销恢复原组', async () => {
  const f = fixture(); f.api.pin = async (id, pinned) => { const tab = f.tabs.find(tab => tab.id === id); tab.pinned = pinned; if (pinned) tab.groupId = -1; };
  const service = createService(f.api); await service.tabAction({ action: 'pin', tabId: 1 }, f.context); await service.undoAction(f.context);
  assert.equal(f.tabs[0].pinned, false); assert.equal(f.tabs[0].groupId, 5);
});
test('多选包含已关闭页、共享目标或多原生目标组时不得移动书签', async () => {
  const f = fixture(); f.tabs.splice(1, 1);
  await assert.rejects(f.service.bulkAction({ action: 'move', tabIds: [1, 2], scope: 'f:b' }, f.context)); assert.equal(f.find('b').children.length, 0);
  f.groups.push({ id: 6, windowId: 7, title: '运维', shared: true }); f.tabs.push({ id: 3, index: 2, windowId: 7, groupId: 6, title: '目标', url: 'https://example.com/target' }); f.state.bindings['7:b'] = 6;
  await assert.rejects(f.service.bulkAction({ action: 'move', tabIds: [1], scope: 'f:b' }, f.context)); assert.equal(f.find('b').children.length, 0);
});
test('同URL两个已开标签批量移组只移动一个对应书签，不制造重复收藏', async () => {
  const f = fixture(); f.tabs[1].url = f.tabs[0].url;
  await f.service.bulkAction({ action: 'move', tabIds: [1, 2], scope: 'f:b' }, f.context);
  assert.equal(f.find('b').children.length, 1); assert.equal(f.tabs[0].groupId, f.tabs[1].groupId);
  await f.service.undoAction(f.context); assert.equal(f.find('b').children.length, 0); assert.equal(f.find('a').children.length, 2);
});
test('多选保存为新分组不移走原书签、不多开页；重启worker仍能撤销', async () => {
  const f = fixture(); await f.service.bulkAction({ action: 'save-folder', tabIds: [1, 2], title: '任务' }, f.context);
  assert.equal(f.find('1').children.find(node => node.title === '任务').children.length, 2); assert.equal(f.find('a').children.length, 2); assert.equal(f.calls.includes('tab-create'), false);
  const restarted = createService(f.api); await restarted.undoAction(f.context); assert.equal(f.find('1').children.some(node => node.title === '任务'), false);
});
