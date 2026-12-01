import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../extension/service.mjs';
import { buildIndex } from '../extension/core.mjs';
import { tree } from './fixtures.mjs';
const index = buildIndex(tree, true), context = { windowId: 1, incognito: false };
function fixture(initial = []) {
  const groups = structuredClone(initial), tabs = [], calls = [];
  let bindings = {}, next = 10;
  const api = {
    tree: async () => tree, tabs: async () => tabs, groups: async () => groups,
    bookmark: async id => index.nodes.get(id), preferences: async () => ({}),
    bindings: async () => bindings, saveBindings: async value => { bindings = value; },
    activate: async id => calls.push(['activate', id]), focus: async id => calls.push(['focus', id]),
    collapseGroup: async id => {
      groups.find(group => group.id === id).collapsed = true;
      calls.push(['collapse', id]);
    },
    create: async (url, windowId) => {
      const tab = { id: tabs.length + 1, url, windowId, groupId: -1 }; tabs.push(tab); return tab;
    },
    group: async (tabId, groupId) => {
      if (groupId === undefined) {
        groupId = next++; groups.push({ id: groupId, title: '', windowId: tabs.find(tab => tab.id === tabId).windowId });
      }
      tabs.find(tab => tab.id === tabId).groupId = groupId; calls.push(['group', tabId, groupId]); return groupId;
    },
    nameGroup: async (id, title) => { groups.find(group => group.id === id).title = title; },
  };
  return { service: createService(api), groups, tabs, calls, api };
}

test('文件夹按需打开只创建指定页面，并归入唯一同名原生组', async () => {
  const f = fixture([{ id: 3, title: '开发工具', windowId: 1, color: 'blue' }]);
  await f.service.open('issue-a', context, { folderId: 'dev' });
  assert.equal(f.tabs.length, 1); assert.equal(f.tabs[0].groupId, 3);
  assert.equal(f.groups.length, 1); assert.equal(f.groups[0].color, 'blue');
});

test('同一文件夹的两个页面并发打开，仅创建一个原生组，重复URL不多开', async () => {
  const f = fixture();
  await Promise.all([f.service.open('issue-a', context, { folderId: 'dev' }), f.service.open('issue-b', context, { folderId: 'dev' })]);
  assert.equal(f.tabs.length, 2); assert.equal(f.groups.length, 1);
  assert.equal(f.groups[0].title, '开发工具');
  assert.equal(f.tabs[0].groupId, f.tabs[1].groupId);
  await f.service.open('issue-a', context, { folderId: 'dev' });
  assert.equal(f.tabs.length, 2);
});

test('同名组不猜测归属，使用已建立映射继续归组；已有页面不迁移', async () => {
  const f = fixture([{ id: 3, title: '开发工具', windowId: 1 }, { id: 4, title: '开发工具', windowId: 1 }]);
  await f.service.open('issue-a', context, { folderId: 'dev' });
  assert.equal(f.groups.length, 3); const own = f.tabs[0].groupId;
  await f.service.open('issue-b', context, { folderId: 'dev' });
  assert.equal(f.groups.length, 3); assert.equal(f.tabs[1].groupId, own);
  await f.service.open('issue-a', context, { groupId: 4 });
  assert.equal(f.tabs[0].groupId, own);
});

test('具体分组支持其他窗口，只开一页；删除和共享组不写入', async () => {
  const f = fixture([{ id: 3, title: '开发工具', windowId: 2 }]);
  f.tabs.push({ id: 99, url: 'https://example.com/already', groupId: 3, windowId: 2 });
  await f.service.open('issue-a', context, { groupId: 3 });
  assert.equal(f.tabs[1].windowId, 2); assert.equal(f.tabs[1].groupId, 3);
  assert.ok(f.calls.some(call => call[0] === 'focus' && call[1] === 2));
  await assert.rejects(() => f.service.open('issue-b', context, { groupId: 999 }), /分组/);
  f.groups[0].shared = true;
  await assert.rejects(() => f.service.open('issue-b', context, { groupId: 3 }), /分组/);
  assert.equal(f.tabs.length, 2);
});

test('打开单页后原生组保持折叠，页面被激活，其余收藏不打开', async () => {
  for (const options of [{ folderId: 'dev' }, { groupId: 3 }]) {
    const f = fixture([{ id: 3, title: '开发工具', windowId: 1, collapsed: true },
      { id: 7, title: '工作台', windowId: 1, collapsed: true }]);
    f.tabs.push({ id: 99, groupId: 3, windowId: 1, url: 'https://example.com/open-dev' },
      { id: 100, groupId: 7, windowId: 1, url: 'https://example.com/open-work' });
    await f.service.open('issue-a', context, options);
    assert.equal(f.groups[0].collapsed, true);
    assert.equal(f.groups[1].collapsed, true);
    assert.equal(f.tabs.length, 3);
    assert.equal(f.tabs.at(-1).groupId, 3);
    assert.equal(f.tabs.some(tab => tab.url.includes('id=1002')), false);
  }
});
