import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceModel, searchWorkspace, createWorkspaceVisits } from '../extension/workspaces.mjs';

const snapshot = () => ({ tree: [{ id: '0', children: [{ id: '1', title: '书签栏', children: [
  { id: 'f', title: '开发', children: Array.from({ length: 10 }, (_, i) => ({ id: 'p' + i, title: '收藏页' + i, url: 'https://example.com/' + i })) },
] }] }], context: { windowId: 1, tabId: 100 }, tabs: Array.from({ length: 10 }, (_, i) =>
  ({ id: 100 + i, title: '原标题' + i, url: 'https://example.com/' + i, groupId: 5, windowId: 1 })),
  groups: [{ id: 5, title: '开发', windowId: 1, color: 'blue' }],
  library: [{ id: 'lib', title: '开发', color: 'blue', pages: Array.from({ length: 10 }, (_, i) =>
    ({ id: 'l' + i, title: '记录页' + i, url: 'https://example.com/' + i })) }], libraryLinks: { 5: 'lib' }, workspacePages: [] });

test('书签与原生记录合并，展示全部真实已开页但不展示未打开收藏', () => {
  const s = snapshot(); s.tabs = s.tabs.slice(0, 3); s.context.tabId = 999;
  const model = workspaceModel(s);
  assert.equal(model.roots.length, 1); assert.equal(model.roots[0].tabs.length, 3);
  assert.equal(model.roots[0].tabs[0].displayTitle, '收藏页0');
  assert.equal(searchWorkspace(s, model.roots[0], '').length, 10);
  assert.equal(s.workspacePages.length, 0);
});
test('已有页面不用先访问也能显示，关闭后移除且不把目录里的未开页加入工作区', () => {
  const s = snapshot(); s.tabs = s.tabs.filter(tab => [100, 101, 103].includes(tab.id));
  s.workspacePages = [{ scope: 'f:f', tabId: 101 }, { scope: 'l:lib', tabId: 103 }];
  assert.deepEqual(workspaceModel(s).roots[0].tabs.map(tab => tab.id), [100, 101, 103]);
  const next = { ...s, tabs: s.tabs.filter(tab => tab.id !== 101) };
  assert.deepEqual(workspaceModel(next).roots[0].tabs.map(tab => tab.id), [100, 103]);
});
test('搜索80条上限不会丢掉靠后URL，隐身及其他窗口选开不泄漏', () => {
  const s = snapshot(); s.library[0].pages = Array.from({ length: 500 }, (_, i) => ({ id: 'l' + i, title: '记录页' + i, url: 'https://example.com/' + i }));
  const entry = workspaceModel(s).roots[0];
  assert.ok(searchWorkspace(s, entry, '记录页499').some(item => item.url.endsWith('/499')));
  const privateS = { ...s, context: { windowId: 2, incognito: true }, tabs: [] };
  assert.equal(workspaceModel(privateS).entries.filter(e => e.key.startsWith('l:')).length, 0);
});
test('工作页记录仅保留实际标签ID，关闭清理并且记录幂等', async () => {
  let value = [], writes = 0;
  const visits = createWorkspaceVisits({ readWorkspace: async () => value, writeWorkspace: async v => { value = structuredClone(v); writes++; } });
  await visits.remember('f:f', { id: 1 }); await visits.remember('f:f', { id: 1 });
  assert.equal(writes, 1); assert.equal((await visits.reconcile([{ id: 1 }])).length, 1);
  assert.equal((await visits.reconcile([])).length, 0);
  await visits.remember('f:f', { id: 2, incognito: true }); assert.equal(value.length, 0);
});

test('工作区保存失败后同一记录仍能重试，返回快照不共享可变数组', async () => {
  let saved = [], attempts = 0;
  const visits = createWorkspaceVisits({ readWorkspace: async () => [], writeWorkspace: async value => {
    if (++attempts === 1) throw Error('暂时失败'); saved = structuredClone(value);
  } });
  await assert.rejects(visits.remember('f:f', { id: 1 }));
  await visits.remember('f:f', { id: 1 }); assert.equal(attempts, 2); assert.equal(saved.length, 1);
  const records = await visits.reconcile([{ id: 1 }]); records.push({ scope: 'f:f', tabId: 9 });
  assert.equal((await visits.reconcile([{ id: 1 }])).length, 1);
});

test('导入归档中的完全相同目录合并展示，别名范围和搜索内容全部保留', () => {
  const s = snapshot(), copy = structuredClone(s.tree[0].children[0].children[0]);
  const reId = node => { node.id = 'copy-' + node.id; node.children?.forEach(reId); }; reId(copy);
  s.tree[0].children.push({ id: '2', title: '其他书签', children: [{ id: 'archive', title: 'Arcify', children: [{ id: 'home', title: 'Home', children: [copy] }] }] });
  s.workspacePages = [{ scope: 'f:copy-f', tabId: 101, title: '已选副本页' }];
  s.tabOrders = { 'f:copy-f': [101, 100] };
  const model = workspaceModel(s), matching = model.entries.filter(entry => entry.title === '开发');
  assert.equal(matching.length, 1); assert.equal(matching[0].key, 'f:f');
  assert.equal(model.byScope.get('f:copy-f'), matching[0]); assert.equal(model.byScope.get('l:lib'), matching[0]);
  assert.deepEqual(matching[0].tabs.map(tab => tab.id), [101, 100, ...Array.from({ length: 8 }, (_, i) => 102 + i)]);
  assert.equal(searchWorkspace(s, matching[0], '').length, 10);
  assert.equal(searchWorkspace(s, matching[0], '收藏页9').length, 1);
});

test('同名但不同标题/URL/子树结构的目录保留，不按名称盲目合并', () => {
  for (const difference of ['title', 'url', 'structure']) {
    const s = snapshot(), copy = structuredClone(s.tree[0].children[0].children[0]);
    copy.id = 'other'; copy.children = copy.children.map(page => ({ ...page, id: 'other-' + page.id }));
    if (difference === 'title') copy.children[0].title = '不同名字';
    if (difference === 'url') copy.children[0].url = 'https://different.example/';
    if (difference === 'structure') copy.children = [{ id: 'nested', title: '子目录', children: copy.children }];
    s.tree[0].children.push({ id: '2', title: '其他书签', children: [copy] });
    assert.equal(workspaceModel(s).entries.filter(entry => entry.title === '开发').length >= 2, true);
  }
});

test('完全相同目录已显式绑定两个真实组时保留独立入口', () => {
  const s = snapshot(), copy = structuredClone(s.tree[0].children[0].children[0]);
  copy.id = 'copy'; copy.children = copy.children.map(page => ({ ...page, id: 'c-' + page.id }));
  s.tree[0].children[0].children.push(copy);
  s.groups.push({ id: 6, title: '开发', windowId: 1, color: 'green' });
  s.folderGroups = { '1:f': 5, '1:copy': 6 };
  const model = workspaceModel(s);
  assert.notEqual(model.byScope.get('f:f'), model.byScope.get('f:copy'));
  assert.deepEqual(model.byScope.get('f:f').groupIds, [5]);
  assert.deepEqual(model.byScope.get('f:copy').groupIds, [6]);
});

test('两个同名真实组无显式归属时不因相同URL误合并', () => {
  const s = snapshot(); s.library = []; s.libraryLinks = {};
  s.groups.push({ id: 6, title: '开发', windowId: 2 });
  s.tabs.push({ id: 900, windowId: 2, groupId: 6, url: s.tabs[0].url });
  const model = workspaceModel(s);
  assert.notEqual(model.byScope.get('g:5'), model.byScope.get('g:6'));
});

test('三级目录与不同父组下同名子目录保留，父组搜索选开页只落在最具体子目录', () => {
  const s = snapshot(); s.tree[0].children[0].children = [
    { id: 'release', title: 'BPM发版', children: [
      { id: 'cn', title: 'CN', children: [{ id: 'cnpage', title: 'CN控制台', url: 'https://example.com/cn' }] },
      { id: 'i18n', title: 'I18N', children: [{ id: 'service', title: '服务', children: [{ id: 'page', title: 'I18N总览', url: 'https://example.com/overview' }] }] },
    ] },
    { id: 'database', title: 'BPM数据库', children: [{ id: 'dbcn', title: 'CN', children: [{ id: 'dbpage', title: 'CN控制台', url: 'https://example.com/cn' }] }] },
  ];
  s.library = []; s.groups = []; s.tabs = [{ id: 100, windowId: 1, groupId: -1, url: 'https://example.com/overview', title: 'I18N总览' }];
  s.workspacePages = [{ scope: 'f:release', tabId: 100, sourceUrl: 'https://example.com/overview' }];
  const model = workspaceModel(s), parent = model.byScope.get('f:release'), nested = model.byScope.get('f:i18n'), leaf = model.byScope.get('f:service');
  assert.equal(parent.children.includes(nested), true); assert.equal(nested.children.includes(leaf), true);
  assert.equal(parent.tabs.length, 0); assert.equal(nested.tabs.length, 0); assert.equal(leaf.tabs.length, 1);
  assert.notEqual(model.byScope.get('f:cn'), model.byScope.get('f:dbcn'));
  assert.equal(model.byScope.get('f:database').children.includes(model.byScope.get('f:dbcn')), true);
  assert.equal(searchWorkspace(s, parent, 'I18N总览')[0].type, 'tab');
});

test('归组后同URL副本不会抢走已明确选开的页面', () => {
  const s = snapshot(); s.tree[0].children[0].children.push({ id: 'nested', title: '目标', children: [{ id: 'same', title: '收藏页0', url: 'https://example.com/0' }] });
  s.workspacePages = [{ scope: 'f:f', tabId: 100 }, { scope: 'f:nested', tabId: 101 }];
  const model = workspaceModel(s);
  assert.equal(model.byScope.get('f:f').tabs.some(tab => tab.id === 100), true);
});

test('重定向后的已选页仍以收藏名搜索，不重复返回未打开的来源URL', () => {
  const s = snapshot(); s.tabs[1].url = 'https://example.com/canonical';
  s.workspacePages = [{ scope: 'f:f', tabId: 101, title: '收藏页1', sourceUrl: 'https://example.com/1' }];
  const entry = workspaceModel(s).byScope.get('f:f'), results = searchWorkspace(s, entry, '收藏页1');
  assert.equal(results.length, 1); assert.equal(results[0].type, 'tab'); assert.equal(results[0].id, 101);
});

test('跨多个工作区搜索保持完整候选，不在各工作区留一份搜索缓存', () => {
  const s = snapshot(); s.library.push({ id: 'other', title: '另一个目录', pages: [{ id: 'other-page', title: '独立页', url: 'https://other.example/' }] });
  const model = workspaceModel(s), first = model.byScope.get('f:f'), second = model.byScope.get('l:other');
  assert.equal(searchWorkspace(s, first, '收藏页2').length, 1);
  assert.equal(searchWorkspace(s, second, '独立页').length, 1);
  assert.equal(searchWorkspace(s, first, '收藏页2').length, 1);
  assert.equal(first.searchItems, undefined); assert.equal(second.searchItems, undefined);
});

test('会话记录为空且当前为固定页时，后台原生组页面全部归入分组，包含丢弃和待导航页', () => {
  const s = snapshot(); s.context.tabId = 500;
  s.tabs = [
    { id: 100, groupId: 5, windowId: 1, url: 'https://example.com/0', discarded: true },
    { id: 101, groupId: 5, windowId: 1, pendingUrl: 'https://example.com/1', lastAccessed: 30 },
    { id: 500, groupId: -1, windowId: 1, pinned: true, url: 'https://example.com/pin' },
    { id: 600, groupId: 5, windowId: 2, url: 'https://example.com/2' },
    { id: 700, groupId: 5, windowId: 1, incognito: true, url: 'https://example.com/3' },
  ];
  const before = structuredClone(s), model = workspaceModel(s);
  assert.deepEqual(model.byScope.get('g:5').tabs.map(tab => tab.id), [101, 100]);
  assert.equal(model.pinned.length, 1); assert.deepEqual(model.other, []);
  assert.deepEqual(s, before);
});

test('同URL真实双标签不合并且新加入后台组的页面无需workspace记录即可显示', () => {
  const s = snapshot(); s.tabs = s.tabs.slice(0, 1); s.context.tabId = 999;
  const base = workspaceModel(s); assert.equal(base.byScope.get('g:5').tabs.length, 1);
  const next = structuredClone(s); next.tabs.push({ ...next.tabs[0], id: 150, lastAccessed: 99 });
  assert.deepEqual(workspaceModel(next).byScope.get('g:5').tabs.map(tab => tab.id).sort((a, b) => a - b), [100, 150]);
});

test('原生移组以实时groupId为准，不被旧workspace记录抢回原分组', () => {
  const s = snapshot(); s.library = []; s.libraryLinks = {};
  s.tree[0].children[0].children.push({ id: 'other', title: '测试', children: [] });
  s.groups.push({ id: 6, title: '测试', windowId: 1 });
  s.folderGroups = { '1:f': 5, '1:other': 6 };
  s.workspacePages = [{ scope: 'f:f', tabId: 101, sourceUrl: 'https://example.com/1' }];
  s.tabs[1].groupId = 6;
  const model = workspaceModel(s);
  assert.equal(model.byScope.get('f:f').tabs.some(tab => tab.id === 101), false);
  assert.equal(model.byScope.get('f:other').tabs.some(tab => tab.id === 101), true);
  assert.equal(model.entries.flatMap(entry => entry.tabs).filter(tab => tab.id === 101).length, 1);
});

test('并发快照中group元数据暂缺也不让已经打开的标签消失', () => {
  const s = snapshot(); s.groups = []; s.library = []; s.libraryLinks = {}; s.context.tabId = 999;
  const model = workspaceModel(s);
  assert.equal(model.other.length, s.tabs.length);
  assert.equal(model.entries.flatMap(entry => entry.tabs).length, 0);
});
