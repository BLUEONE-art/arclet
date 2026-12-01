// Only the active HTTP(S) page is injected. Remember the user's default across
// browser restarts; window IDs and same-session overrides must never go on disk.
export function setupDrawnRail(chrome) {
  let statePromise, writes = Promise.resolve(), refreshTimer, restoreTask;
  const injections = new Map();
  const state = () => statePromise ||= Promise.all([
    chrome.storage.session.get(['drawnWindows', 'drawnDisabledWindows']),
    chrome.storage.local.get('drawnAutoStart'),
  ]).then(async ([session, local]) => {
    const value = {
      enabled: new Set(session.drawnWindows || []),
      disabled: new Set(session.drawnDisabledWindows || []),
      autoStart: local.drawnAutoStart !== false,
    };
    // Upgrade from the temporary-only switch. The requested default is on,
    // but a subsequently saved explicit off choice is never overwritten.
    if (typeof local.drawnAutoStart !== 'boolean') await chrome.storage.local.set({ drawnAutoStart: true });
    return value;
  });
  const persist = async value => {
    await chrome.storage.local.set({ drawnAutoStart: value.autoStart });
    await chrome.storage.session.set({ drawnWindows: [...value.enabled], drawnDisabledWindows: [...value.disabled] });
  };
  const change = fn => {
    const task = writes.catch(() => {}).then(async () => {
      const value = await state();
      const before = { enabled: new Set(value.enabled), disabled: new Set(value.disabled), autoStart: value.autoStart };
      try { return await fn(value); }
      catch (error) {
        Object.assign(value, before);
        await persist(value).catch(() => {});
        throw error;
      }
    });
    writes = task; return task;
  };
  function inject(tab) {
    if (!tab || tab.incognito || tab.discarded || !/^https?:/.test(tab.pendingUrl || tab.url || '')) return Promise.resolve(false);
    // Coalesce activation/creation/loading events for one document. Immediate
    // injection does not wait for slow resources; permission checks remain Chrome's.
    const key = `${tab.id}:${tab.pendingUrl || tab.url || ''}`;
    if (injections.has(key)) return injections.get(key);
    const task = chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['drawn.js'], injectImmediately: true })
      .then(() => true, () => false).finally(() => { if (injections.get(key) === task) injections.delete(key); });
    injections.set(key, task); return task;
  }
  function enable(tab) {
    return change(async value => {
      if (!/^https?:/.test(tab?.pendingUrl || tab?.url || '') || tab.incognito) throw Error('请在普通 HTTP/HTTPS 网页上开启自绘预览。');
      value.enabled.add(tab.windowId); value.disabled.delete(tab.windowId); value.autoStart = true;
      await persist(value);
      await chrome.sidePanel?.close?.({ windowId: tab.windowId }).catch(() => {});
      if (!(await inject(tab))) throw Error('无法在此页显示，请检查网页访问权限。');
      return { enabled: true };
    });
  }
  function disable(windowId) {
    return change(async value => {
      value.enabled.delete(windowId); value.disabled.add(windowId); value.autoStart = false;
      await persist(value);
      // This window closes now; other already-open enabled windows are unchanged.
      // The last explicit on/off choice is the default for new windows/restarts.
      const tabs = await chrome.tabs.query({ windowId });
      await Promise.all(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: 'drawnRemove' }).catch(() => {})));
      return { enabled: false };
    });
  }
  const status = async windowId => {
    const value = await state();
    if (!value.disabled.has(windowId) && !value.enabled.has(windowId) && value.autoStart) {
      await change(async current => {
        if (current.autoStart && !current.disabled.has(windowId)) {
          current.enabled.add(windowId);
          await chrome.storage.session.set({ drawnWindows: [...current.enabled], drawnDisabledWindows: [...current.disabled] });
        }
      });
    }
    return { enabled: !value.disabled.has(windowId) && value.enabled.has(windowId) };
  };
  const hasRail = tab => chrome.tabs.sendMessage(tab.id, { type: 'drawnPresence' }).then(reply => Boolean(reply?.visible), () => false);
  chrome.action?.onClicked?.addListener(async tab => {
    try {
      if ((await status(tab.windowId)).enabled && await hasRail(tab)) return await disable(tab.windowId);
      // A preferred-on but ungranted page is not a visible rail. Clicking grants
      // activeTab and shows it rather than accidentally saving an off default.
      await enable(tab);
    } catch (error) { await chrome.action.setTitle({ tabId: tab.id, title: error.message }).catch(() => {}); }
  });
  chrome.commands?.onCommand?.addListener(async command => {
    if (!['open-directory-panel', 'global-search'].includes(command)) return;
    const tab = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab) return;
    try {
      if (command === 'global-search') {
        if (!(await status(tab.windowId)).enabled) await enable(tab); else if (!(await inject(tab))) throw Error('无法在此页显示，请检查网页访问权限。');
        await chrome.tabs.sendMessage(tab.id, { type: 'drawnCommand' });
      } else if ((await status(tab.windowId)).enabled && await hasRail(tab)) await disable(tab.windowId); else await enable(tab);
    } catch (error) { await chrome.action?.setTitle({ tabId: tab.id, title: error.message }).catch(() => {}); }
  });
  chrome.tabs.onActivated?.addListener(async ({ tabId }) => {
    try { await maybeInject(await chrome.tabs.get(tabId)); } catch {}
  });
  async function maybeInject(tab) {
    if (!tab?.active || tab.incognito || tab.discarded || !/^https?:/.test(tab.pendingUrl || tab.url || '')) return;
    if ((await status(tab.windowId)).enabled) await inject(tab);
  }
  chrome.tabs.onCreated?.addListener(tab => { maybeInject(tab).catch(() => {}); });
  chrome.tabs.onUpdated?.addListener(async (_id, change, tab) => {
    // A new tab may first be about:blank. Retry on URL/loading as soon as its
    // document becomes injectable, with completion as a bounded fallback only.
    if (change.url || change.status === 'loading' || change.status === 'complete') await maybeInject(tab);
  });
  function changed() {
    clearTimeout(refreshTimer); refreshTimer = setTimeout(async () => {
      const value = await state(); if (!value.autoStart && !value.enabled.size) return;
      const tabs = await chrome.tabs.query({ active: true });
      await Promise.all(tabs.filter(tab => !tab.incognito).map(async tab => {
        if ((await status(tab.windowId)).enabled) await chrome.tabs.sendMessage(tab.id, { type: 'drawnRefresh' }).catch(() => {});
      }));
    }, 180);
  }
  for (const name of ['onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached']) chrome.tabs[name]?.addListener(changed);
  chrome.tabs.onUpdated?.addListener((_id, change) => { if (change.url || change.title || change.pinned !== undefined || change.groupId !== undefined) changed(); });
  for (const name of ['onCreated', 'onRemoved', 'onUpdated', 'onMoved']) chrome.tabGroups[name]?.addListener(changed);
  for (const name of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) chrome.bookmarks[name]?.addListener(changed);
    chrome.storage.onChanged?.addListener((changes, area) => { if (area === 'local' && (changes.groupStyles || changes.libraryFolders || changes.favorites) || area === 'session' && changes.sidebarUndo) changed(); });
  chrome.windows?.onRemoved?.addListener(windowId => change(async value => {
    const removed = value.enabled.delete(windowId) | value.disabled.delete(windowId);
    // Closing the last window is not the user switching the preference off.
    if (removed) await chrome.storage.session.set({ drawnWindows: [...value.enabled], drawnDisabledWindows: [...value.disabled] });
  }).catch(() => {}));
  async function restore(force = false) {
    if (restoreTask) return restoreTask;
    restoreTask = (async () => {
      const version = chrome.runtime.getManifest().version;
      if (!force && (await chrome.storage.session.get('drawnRestoreVersion')).drawnRestoreVersion === version) return;
      await state();
      // One bounded active-page pass per startup/reload, never restore background
      // discarded tabs, never request permissions, and never recover old window IDs.
      const tabs = await chrome.tabs.query({ active: true, windowType: 'normal' });
      await Promise.all(tabs.map(tab => maybeInject(tab)));
      await chrome.storage.session.set({ drawnRestoreVersion: version });
    })().finally(() => { restoreTask = null; });
    return restoreTask;
  }
  chrome.permissions?.onAdded?.addListener(() => restore(true).catch(() => {}));
  return { enable, disable, status, restore };
}
