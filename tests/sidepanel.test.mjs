import test from 'node:test';
import assert from 'node:assert/strict';
import { searchDirectories } from '../extension/directories.mjs';
import { setupSidePanel } from '../extension/panel-host.mjs';

test('目录直接列分组并匹配组内页面，读取与搜索不创建标签', () => {
  const snapshot = { tree: [], tabs: [], groups: [], context: { windowId: 1 }, library: [
    { id: 'lib', title: '开发', color: 'blue', pages: [{ id: 'a', title: '部署控制台', url: 'https://example.com/build' }] },
  ] };
  assert.equal(searchDirectories(snapshot)[0].scope, 'l:lib');
  assert.equal(searchDirectories(snapshot, '部署')[0].matches, 1);
  assert.equal(searchDirectories(snapshot, '部署')[0].pageQuery, '部署');
  assert.equal(searchDirectories(snapshot, '开发')[0].pageQuery, '');
  assert.equal(searchDirectories(snapshot, '不存在').length, 0);
  assert.equal(searchDirectories({ ...snapshot, context: { incognito: true } }).length, 0);
});

test('侧面板用原生宿主打开，关闭只通知释放，不创建/恢复标签', async () => {
  let command, closed; const calls = [];
  setupSidePanel({ sidePanel: { setPanelBehavior: async value => calls.push(['behavior', value]),
    open: async value => calls.push(['open', value]), onClosed: { addListener: fn => { closed = fn; } } },
    commands: { onCommand: { addListener: fn => { command = fn; } } },
    windows: { getLastFocused: async () => ({ id: 7 }) }, runtime: { sendMessage: async value => calls.push(['message', value]) } });
  command('not-ours'); command('open-directory-panel'); closed({ windowId: 7 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.find(call => call[0] === 'open'), ['open', { windowId: 7 }]);
  assert.deepEqual(calls.find(call => call[0] === 'message'), ['message', { type: 'panelClosed', windowId: 7 }]);
});
