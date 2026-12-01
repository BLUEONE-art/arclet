import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDrawnRail } from '../extension/drawn-host.mjs';

function fixture({ windows = [7], denied = false, deferred = false, autoStart = false, disabledWindows = [] } = {}) {
  const listeners = new Map(), calls = [], store = { drawnWindows: windows, drawnDisabledWindows: disabledWindows };
  const local = autoStart === null ? {} : { drawnAutoStart: autoStart };
  let release, visible = false;
  const event = name => ({ addListener(fn) { const list = listeners.get(name) || []; list.push(fn); listeners.set(name, list); } });
  const tab = { id:1, windowId:7, active:true, url:'https://example.com/' };
  const tabs = [tab];
  const chrome = {
    runtime: { getManifest: () => ({ version:'0.17.8' }) },
    storage:{
      local:{ get:async () => structuredClone(local), set:async value => Object.assign(local, value) },
      session:{ get:async () => structuredClone(store), set:async value => Object.assign(store, value) },
    },
    tabs:{ get:async () => tab, query:async query => tabs.filter(t => (query.active === undefined || t.active === query.active) && (query.windowId === undefined || t.windowId === query.windowId)),
      sendMessage:async (_id, message) => message.type === 'drawnPresence' ? { visible } : {},
      onActivated:event('activate'), onUpdated:event('update'), onCreated:event('create') },
    scripting:{ executeScript(data) { calls.push(data); if (denied) return Promise.reject(Error('No host permission')); return deferred ? new Promise(resolve => { release = resolve; }) : Promise.resolve([]); } },
    action:{ setTitle:async () => {}, onClicked:event('click') }, tabGroups:{}, bookmarks:{},
    windows:{ onRemoved:event('windowRemoved') },
  };
  const rail = setupDrawnRail(chrome);
  const emit = async (name, ...args) => Promise.all((listeners.get(name) || []).map(fn => fn(...args)));
  return { tab, tabs, calls, store, local, chrome, rail, emit, release:() => release?.([]), setVisible:value => { visible = value; } };
}

test('启用窗的新页面在创建/URL/loading就立即注入，不等待complete', async () => {
  const f = fixture();
  await f.emit('update', 1, { status:'loading' }, f.tab);
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].injectImmediately, true);
  f.calls.length = 0;
  await f.emit('update', 1, { url:'https://example.com/new' }, f.tab);
  assert.equal(f.calls.length, 1);
  f.calls.length = 0;
  await f.emit('create', f.tab); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
});

test('创建时about:blank可在后续pendingUrl变成网页后补注入', async () => {
  const f = fixture();
  await f.emit('create', { ...f.tab, url:'about:blank' }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 0);
  await f.emit('update', 1, { status:'loading' }, { ...f.tab, url:'about:blank', pendingUrl:'https://example.com/new' });
  assert.equal(f.calls.length, 1);
});

test('后台、未启用窗、隐身、丢弃和非网页不注入；不申请全站权限', async () => {
  const f = fixture();
  for (const patch of [{ active:false }, { windowId:8 }, { incognito:true }, { discarded:true }, { url:'chrome://settings/' }]) {
    await f.emit('update', 1, { status:'loading' }, { ...f.tab, ...patch });
  }
  assert.equal(f.calls.length, 0);
  assert.equal('permissions' in f.chrome, false);
});

test('创建/激活/loading并发只执行一次，失败不清空已启用窗口', async () => {
  const f = fixture({ deferred:true });
  const first = f.emit('update', 1, { status:'loading' }, f.tab);
  const second = f.emit('activate', { tabId:1, windowId:7 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1); f.release(); await Promise.all([first, second]);
  const denied = fixture({ denied:true });
  await denied.emit('update', 1, { status:'loading' }, denied.tab);
  assert.equal((await denied.rail.status(7)).enabled, true);
  assert.deepEqual(denied.store.drawnWindows, [7]);
});

test('重启后只凭持久默认重建新windowId；默认首次为开', async () => {
  const f = fixture({ windows:[], autoStart:null });
  f.tab.windowId = 31;
  await f.rail.restore();
  assert.equal(f.local.drawnAutoStart, true);
  assert.equal((await f.rail.status(31)).enabled, true);
  assert.deepEqual(f.store.drawnWindows, [31]);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(Object.keys(f.local), ['drawnAutoStart']);
  await f.rail.restore(); assert.equal(f.calls.length, 1, 'ordinary worker wake does not rescan');
  await f.rail.restore(true); assert.equal(f.calls.length, 2, 'startup can repair an already loaded active tab');
});

test('明确关闭跨重启保留；关闭最后窗口不关闭持久默认', async () => {
  const f = fixture({ autoStart:true });
  await f.emit('windowRemoved', 7);
  assert.equal(f.local.drawnAutoStart, true); assert.deepEqual(f.store.drawnWindows, []);
  await f.rail.enable(f.tab); await f.rail.disable(7);
  assert.equal(f.local.drawnAutoStart, false);
  const restarted = fixture({ windows:[], autoStart:f.local.drawnAutoStart });
  await restarted.rail.restore(); assert.equal(restarted.calls.length, 0);
  assert.equal((await restarted.rail.status(27)).enabled, false);
});

test('当前窗口关闭不影响已启用其他窗口，重新开启不复活本会话明确关闭窗', async () => {
  const f = fixture({ windows:[7,8], autoStart:true });
  await f.rail.disable(7);
  assert.equal((await f.rail.status(8)).enabled, true);
  assert.equal((await f.rail.status(9)).enabled, false);
  await f.rail.enable({ ...f.tab, windowId:8 });
  assert.equal((await f.rail.status(7)).enabled, false);
  assert.equal((await f.rail.status(9)).enabled, true);
});

test('偏好开但尚未成功显示时，第一次工具栏点击开启而非关闭', async () => {
  const f = fixture({ windows:[], autoStart:true });
  await f.emit('click', f.tab); assert.equal(f.calls.length, 1);
  assert.equal(f.local.drawnAutoStart, true);
  f.setVisible(true); await f.emit('click', f.tab);
  assert.equal(f.local.drawnAutoStart, false);
  assert.equal((await f.rail.status(7)).enabled, false);
});

test('重启恢复跳过后台/丢弃/隐身/扩展页；无权限失败不清掉默认', async () => {
  const f = fixture({ windows:[], autoStart:true, denied:true });
  f.tabs.push(...[
    { id:2, windowId:8, active:true, discarded:true, url:'https://example.com/' },
    { id:3, windowId:9, active:true, incognito:true, url:'https://example.com/' },
    { id:4, windowId:10, active:false, url:'https://example.com/' },
    { id:5, windowId:11, active:true, url:'chrome-extension://other/listen1.html' },
  ]);
  await f.rail.restore();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].target.tabId, 1);
  assert.equal(f.local.drawnAutoStart, true);
  assert.equal((await f.rail.status(7)).enabled, true);
});

test('启用失败和存储失败不留下错误默认，后续操作可继续', async () => {
  const f = fixture({ windows:[], autoStart:false, denied:true });
  await assert.rejects(f.rail.enable(f.tab));
  assert.equal(f.local.drawnAutoStart, false); assert.deepEqual(f.store.drawnWindows, []);
  const g = fixture({ autoStart:true });
  let fail = true;
  const set = g.chrome.storage.local.set;
  g.chrome.storage.local.set = async value => { if (fail) { fail = false; throw Error('disk'); } return set(value); };
  await assert.rejects(g.rail.disable(7));
  assert.equal((await g.rail.status(7)).enabled, true);
  await g.rail.disable(7); assert.equal(g.local.drawnAutoStart, false);
});
