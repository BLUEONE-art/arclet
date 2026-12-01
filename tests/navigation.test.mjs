import test from 'node:test';
import assert from 'node:assert/strict';
import { navigationIntent } from '../extension/navigation-model.mjs';
import { palettePages } from '../extension/command-model.mjs';
import { createService } from '../extension/service.mjs';

test('网址补协议并完整保留参数，普通词作为搜索，拒绝危险协议和凭据', () => {
  assert.equal(navigationIntent('example.com/a?q=1#b').url, 'https://example.com/a?q=1#b');
  assert.equal(navigationIntent('localhost:8766/a').url, 'http://localhost:8766/a');
  assert.equal(navigationIntent('https://例子.测试/').type, 'url');
  assert.equal(navigationIntent('Chrome memory tips').type, 'web-search');
  for (const value of ['javascript:alert(1)', 'file:///tmp/a', 'data:text/html,a', 'chrome://settings', 'https://user:pass@example.com/']) assert.equal(navigationIntent(value).type, 'blocked');
  assert.equal(navigationIntent('> 固定'), null);
});

test('搜索有已开页先切换，无匹配词可搜索，URL精确命中不重复增加打开项', () => {
  const snapshot = { tree: [], tabs: [{ id: 1, title: 'Alpha', url: 'https://example.com/a', windowId: 7, groupId: -1 }], groups: [], context: { windowId: 7 }, settings: {} };
  const matches = palettePages(snapshot, 'Alpha');
  assert.equal(matches[0].type, 'tab'); assert.equal(matches.at(-1).type, 'web-search');
  assert.equal(palettePages(snapshot, 'https://example.com/a').length, 1);
  assert.equal(palettePages(snapshot, 'unknown words')[0].type, 'web-search');
  assert.equal(palettePages(snapshot, 'https://other.example/')[0].type, 'url');
});

function fixture() {
  const calls = [], context = { tabId: 99, windowId: 7, incognito: false };
  const tabs = [{ id: 1, url: 'https://existing.example/', windowId: 7 }];
  const api = { tree: async () => [], preferences: async () => ({}), tabs: async () => tabs,
    activate: async id => calls.push(['activate', id]),
    create: async (url, windowId) => { calls.push(['create', url]); const tab = { id: 50, url, windowId }; tabs.push(tab); return tab; },
    replaceSearchTab: async (id, url, windowId) => { calls.push(['replace', id, url]); return { id, url, windowId }; },
    searchSearchTab: async (id, text) => calls.push(['search-current', id, text]),
    searchNewTab: async text => calls.push(['search-new', text]),
    bookmark: async () => ({ id: 'b', url: 'https://bookmark.example/' }) };
  return { service: createService(api), calls, context };
}

test('搜索新页复用自己打开网址/收藏，不额外创建；已有网址只切换', async () => {
  const f = fixture(), options = { reuseSearchTab: true };
  const result = await f.service.navigate('https://new.example/', f.context, options);
  assert.equal(result.tabId, 99); assert.equal(f.calls[0][0], 'replace');
  await f.service.open('b', f.context, options);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 0);
  await f.service.navigate('existing.example', f.context, options);
  assert.equal(f.calls.at(-1)[0], 'activate'); assert.equal(f.calls.at(-1)[1], 1);
});

test('浮层网址另开，搜索使用默认引擎且搜索新页不覆盖业务页', async () => {
  const f = fixture();
  await f.service.navigate('new.example', f.context);
  assert.equal(f.calls[0][0], 'create');
  await f.service.navigate('ordinary query', f.context); assert.deepEqual(f.calls.at(-1), ['search-new', 'ordinary query']);
  await f.service.navigate('ordinary query', f.context, { reuseSearchTab: true }); assert.deepEqual(f.calls.at(-1), ['search-current', 99, 'ordinary query']);
  await assert.rejects(f.service.navigate('javascript:alert(1)', f.context));
});
