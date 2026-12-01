import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPages } from '../extension/search.mjs';
import { tree, currentUrl } from './fixtures.mjs';
const snapshot = { tree, context: { windowId: 1, incognito: false },
  tabs: [{ id: 1, title: '已打开的场景页', url: currentUrl, windowId: 1, groupId: 7 },
    { id: 2, title: 'GitHub', url: 'https://github.com/', windowId: 1, groupId: 8 }],
  groups: [{ id: 7, title: '工作台', windowId: 1 }, { id: 8, title: '开发工具', windowId: 1 }] };

test('已开标签与收藏合并，去除同URL重复项，并可按收藏原名搜索已有页面', () => {
  const data = searchPages(snapshot, 'Workspace 场景');
  assert.equal(data.items.length, 1); assert.equal(data.items[0].type, 'tab');
  assert.equal(searchPages(snapshot, '产品', 'f:work').items[0].id, 'design');
  assert.equal(searchPages(snapshot, '产品', 'f:dev').total, 0);
});

test('原生分组搜索含同名书签目录，单页结果带精确groupId', () => {
  const data = searchPages(snapshot, '工单', 'g:8');
  assert.deepEqual(data.items.map(item => item.id), ['issue-a', 'issue-b']);
  assert.equal(data.items[0].groupId, 8);
  assert.equal(searchPages(snapshot, 'GitHub', 'g:7').total, 0);
  assert.equal(searchPages(snapshot, '', 'g:999').total, 0);
  const duplicate = structuredClone(snapshot);
  duplicate.tree[0].children[1].children.push({ id: 'ambiguous', title: '开发工具', children: [{ id: 'x', title: '工单', url: 'https://example.com/x' }] });
  assert.equal(searchPages(duplicate, '工单', 'g:8').total, 0);
});

test('选父文件夹包含子目录，搜索保留参数差异，隐身标签不混入', () => {
  const data = searchPages(snapshot, '工单 1002', 'f:dev');
  assert.equal(data.items[0].id, 'issue-b'); assert.equal(data.items[0].folderId, 'dev');
  const privateCopy = structuredClone(snapshot); privateCopy.tabs[0].incognito = true;
  assert.equal(searchPages(privateCopy, 'Workspace 场景').items[0].type, 'bookmark');
});
