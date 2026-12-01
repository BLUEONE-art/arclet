import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDrawnRail } from '../extension/drawn-host.mjs';

test('全局快捷命令按需注入当前页并发送命令，不开新页、不新增常驻端口', async () => {
  const listeners = new Map(), calls = [], store = { drawnWindows: [] };
  const event = name => ({ addListener: fn => listeners.set(name, fn) });
  const tab = { id: 1, windowId: 7, url: 'https://example.com/', active: true };
  const chrome = {
    storage: { local: { get:async () => ({ drawnAutoStart:false }), set:async () => {} },
      session: { get: async () => structuredClone(store), set: async data => Object.assign(store, data) } },
    commands: { onCommand: event('command') },
    scripting: { executeScript: async data => calls.push(['inject', data.target.tabId]) },
    tabs: { query: async () => [tab], sendMessage: async (id, message) => calls.push(['message', id, message.type]),
      onActivated: event('activate'), onUpdated: event('updated') }, tabGroups: {}, bookmarks: {},
    action: { setTitle: async () => {} },
  };
  setupDrawnRail(chrome);
  await listeners.get('command')('global-search');
  assert.deepEqual(calls, [['inject', 1], ['message', 1, 'drawnCommand']]);
  assert.deepEqual(store.drawnWindows, [7]);
  calls.length = 0; await listeners.get('command')('global-search');
  assert.deepEqual(calls, [['inject', 1], ['message', 1, 'drawnCommand']]);
  calls.length = 0; await listeners.get('command')('unknown'); assert.deepEqual(calls, []);
});
