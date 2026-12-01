export function chromeBridge(windowId) {
  async function request(type, payload) {
    try {
      const reply = await chrome.runtime.sendMessage({ type, payload, ...(Number.isInteger(windowId) ? { windowId } : {}) });
      if (!reply?.ok) throw new Error(reply?.error || '扩展未响应，请刷新网页后重试。');
      return reply.value;
    } catch (error) {
      throw new Error(error.message || '无法读取收藏，请刷新网页。');
    }
  }
  return {
    preferences: async () => (await chrome.storage.local.get('preferences')).preferences || {},
    watchPreferences(callback) {
      const listener = (changes, area) => {
        if (area === 'local' && changes.preferences) callback(changes.preferences.newValue || {});
      };
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    },
    snapshot: () => request('snapshot'),
    open: (id, options = {}) => request('open', { id, ...options }),
    openLibrary: (libraryId, id, options = {}) => request('openLibrary', { libraryId, id, ...options }),
    openMany: items => request('openMany', { items }),
    favoriteAction: payload => request('favoriteAction', payload),
    openFavorite: url => request('openFavorite', { url }),
    bulkAction: payload => request('bulkAction', payload),
    undoAction: () => request('undoAction'),
    tabAction: payload => request('tabAction', payload),
    treeToggle: (scope, expanded) => request('treeToggle', { scope, expanded }),
    groupAction: payload => request('groupAction', payload),
    bookmarkAction: payload => request('bookmarkAction', payload),
    openRecent: url => request('openRecent', { url }),
    navigate: text => request('navigate', { text }),
    dismissSearchPage: () => request('dismissSearchPage'),
    activate: id => request('activate', { id }),
    visitWorkspace: (scope, tabId, title, sourceUrl, peek) => request('visitWorkspace', { scope, tabId, title, sourceUrl, peek }),
    configure: patch => request('configure', patch),
    iconUrl: url => chrome.runtime.getURL('_favicon/') + '?pageUrl=' +
      encodeURIComponent(url) + '&size=32',
    subscribe(callback) {
      // Listeners live only in the visible popup; no port keeps the worker alive.
      let timer;
      const schedule = () => { clearTimeout(timer); timer = setTimeout(callback, 180); };
      const listeners = [];
      const listen = (event, fn = schedule) => { event.addListener(fn); listeners.push([event, fn]); };
      for (const name of ['onActivated', 'onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached']) listen(chrome.tabs[name]);
      listen(chrome.tabs.onUpdated, (_id, change) => {
        if (change.url || change.title || change.pinned !== undefined || change.groupId !== undefined) schedule();
      });
      for (const name of ['onCreated', 'onRemoved', 'onUpdated', 'onMoved']) listen(chrome.tabGroups[name]);
      for (const name of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) listen(chrome.bookmarks[name]);
      return () => { clearTimeout(timer); for (const [event, fn] of listeners) event.removeListener(fn); };
    },
  };
}
