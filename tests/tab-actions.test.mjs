import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../extension/service.mjs';
import { globalPages, commandItems } from '../extension/command-model.mjs';
import { workspaceModel } from '../extension/workspaces.mjs';
const tree = [{ id: '0', children: [{ id: '1', title: '书签栏', children: [{ id: 'a', title: '开发', children: [{ id: 'p', title: '生产页', url: 'https://example.com/a' }] }, { id: 'b', title: '运维', children: [{ id: 'q', title: '监控', url: 'https://example.com/b' }] }] }] }];
function fixture() {
  let aliases = {}, orders = {}, records = [{ scope: 'f:a', tabId: 1 }, { scope: 'f:a', tabId: 2 }], bindings = { '7:a': 5 };
  const tabs = [{ id: 1, index: 0, url: 'https://example.com/a', title: '长标题', windowId: 7, groupId: 5, lastAccessed: 20 }, { id: 2, index: 1, url: 'https://example.com/c', title: '页二', windowId: 7, groupId: 5, lastAccessed: 30 }, { id: 9, windowId: 9, url: 'https://remote.example/' }];
  const groups = [{ id: 5, windowId: 7, title: '开发' }], calls = [];
  const api = { tree: async () => tree, tabs: async () => tabs, preferences: async () => ({}), groups: async () => groups,
    readWorkspace: async () => records, writeWorkspace: async next => { records = structuredClone(next); },
    readTabAliases: async () => aliases, writeTabAliases: async next => { aliases = structuredClone(next); },
    readTabOrders: async () => orders, writeTabOrders: async next => { orders = structuredClone(next); },
    bindings: async () => bindings, saveBindings: async next => { bindings = next; },
    remove: async id => { calls.push(['remove', id]); tabs.splice(tabs.findIndex(tab => tab.id === id), 1); },
    pin: async (id, pinned) => { calls.push(['pin', id, pinned]); tabs.find(tab => tab.id === id).pinned = pinned; },
    move: async (id, index) => calls.push(['move', id, index]),
    group: async (id, target = 6) => { calls.push(['group', id, target]); tabs.find(tab => tab.id === id).groupId = target; return target; },
    nameGroup: async (id, title) => groups.push({ id, title, windowId: 7 }), activate: async () => {},
  };
  return { service: createService(api), tabs, calls, context: { windowId: 7, tabId: 1 } };
}

test('重命名只改变显示名且参与搜索，固定关闭仅作用于当前窗口', async () => {
  const f = fixture();
  await f.service.tabAction({ action: 'rename', tabId: 1, title: '生产控制台' }, f.context);
  const snapshot = await f.service.snapshot(f.context);
  assert.equal(workspaceModel(snapshot).byScope.get('f:a').tabs.find(tab => tab.id === 1).displayTitle, '生产控制台');
  assert.equal(globalPages(snapshot, '生产控制台')[0].id, 1);
  assert.equal(tree[0].children[0].children[0].children[0].title, '生产页');
  await f.service.tabAction({ action: 'pin', tabId: 1 }, f.context); assert.equal(f.tabs[0].pinned, true);
  await assert.rejects(f.service.tabAction({ action: 'close', tabId: 9 }, f.context));
  await f.service.tabAction({ action: 'close', tabId: 2 }, f.context); assert.equal(f.tabs.some(tab => tab.id === 2), false);
});

test('拖动切手动排序可恢复最近，移组只移动一个页并清理旧工作区归属', async () => {
  const f = fixture();
  await f.service.tabAction({ action: 'reorder', tabId: 1, scope: 'f:a', beforeId: 2 }, f.context);
  assert.deepEqual(workspaceModel(await f.service.snapshot(f.context)).byScope.get('f:a').tabs.map(tab => tab.id), [1, 2]);
  await f.service.tabAction({ action: 'recent', tabId: 1, scope: 'f:a' }, f.context);
  assert.deepEqual(workspaceModel(await f.service.snapshot(f.context)).byScope.get('f:a').tabs.map(tab => tab.id), [2, 1]);
  await f.service.tabAction({ action: 'move', tabId: 1, scope: 'f:b' }, f.context);
  const model = workspaceModel(await f.service.snapshot(f.context));
  assert.deepEqual(model.byScope.get('f:b').tabs.map(tab => tab.id), [1]);
  assert.deepEqual(model.byScope.get('f:a').tabs.map(tab => tab.id), [2]);
  assert.equal(f.calls.filter(call => call[0] === 'group').length, 1);
  await assert.rejects(f.service.tabAction({ action: 'move', tabId: 1, scope: 'f:unknown' }, f.context));
});

test('全局查找跨目录、最近页且已打开优先，命令支持中文和参数', async () => {
  const f = fixture(), snapshot = await f.service.snapshot(f.context);
  snapshot.recentPages = [{ url: 'https://recent.example/', accessedAt: 100 }];
  assert.equal(globalPages(snapshot, '监控')[0].type, 'bookmark');
  assert.equal(globalPages(snapshot, 'recent')[0].type, 'recent');
  assert.equal(globalPages(snapshot, '')[0].type, 'tab');
  assert.equal(commandItems(snapshot, '> 固定')[0].action, 'pin');
  assert.equal(commandItems(snapshot, '> 重命名 短名称')[0].titleValue, '短名称');
  assert.equal(commandItems(snapshot, '> 移到 运维')[0].scope, 'f:b');
  assert.equal(commandItems(snapshot, '> 关闭')[0].action, 'close');
});
