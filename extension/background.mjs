import { createService } from './service.mjs';
import { setupDrawnRail } from './drawn-host.mjs';
const drawnRail = setupDrawnRail(chrome);
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false }).catch(() => {});

let cachedTree;
const groupMetadata = new Map();
const groupSignature = group => [group.title, group.color, Boolean(group.shared)].join('\u0000');
function rememberGroup(group) { groupMetadata.set(group.id, groupSignature(group)); return group; }
const compactTab = ({ id, index, windowId, groupId, url, pendingUrl, title, active, incognito, pinned, discarded, lastAccessed }) =>
  ({ id, index, windowId, groupId, url, pendingUrl, title, active, incognito, pinned, discarded, lastAccessed });
const searchPageUrl = chrome.runtime.getURL('newtab.html');
const isSearchPage = tab => [searchPageUrl, 'chrome://newtab/', 'chrome://newtab'].includes(tab?.url || tab?.pendingUrl);
async function searchSource(id, windowId) {
  const tab = await chrome.tabs.get(id);
  if (tab.windowId !== windowId || tab.incognito || !isSearchPage(tab)) throw Error('搜索新页已变化，不会修改当前工作页。');
  return tab;
}
const api = {
  tree: () => cachedTree ||= chrome.bookmarks.getTree(),
  tabs: async () => (await chrome.tabs.query({})).filter(tab =>
    !(tab.url || tab.pendingUrl || '').startsWith(chrome.runtime.getURL(''))).map(compactTab),
  bookmark: async id => { try { return (await chrome.bookmarks.get(id))[0]; } catch { return null; } },
  bookmarkSubtree: async id => { try { return (await chrome.bookmarks.getSubTree(id))[0]; } catch { return null; } },
  createBookmark: async data => { const value = await chrome.bookmarks.create(data); cachedTree = undefined; return value; },
  updateBookmark: async (id, data) => { const value = await chrome.bookmarks.update(id, data); cachedTree = undefined; return value; },
  moveBookmark: async (id, data) => { const value = await chrome.bookmarks.move(id, data); cachedTree = undefined; return value; },
  removeBookmarkTree: async id => { await chrome.bookmarks.removeTree(id); cachedTree = undefined; },
  removeBookmark: async id => { await chrome.bookmarks.remove(id); cachedTree = undefined; },
  readLibraryFolders: async () => (await chrome.storage.local.get('libraryFolders')).libraryFolders || {},
  writeLibraryFolders: libraryFolders => chrome.storage.local.set({ libraryFolders }),
  readFavorites: async () => (await chrome.storage.local.get('favorites')).favorites || {},
  writeFavorites: favorites => chrome.storage.local.set({ favorites }),
  readUndo: async windowId => (await chrome.storage.session.get('sidebarUndo')).sidebarUndo?.[String(windowId)] || [],
  writeUndo: async (windowId, entries) => { const all = (await chrome.storage.session.get('sidebarUndo')).sidebarUndo || {}; all[String(windowId)] = entries; await chrome.storage.session.set({ sidebarUndo: Object.fromEntries(Object.entries(all).slice(-10)) }); },
  ungroup: id => chrome.tabs.ungroup(id),
  readTreeExpansion: async () => (await chrome.storage.session.get('treeExpansion')).treeExpansion || {},
  writeTreeExpansion: treeExpansion => chrome.storage.session.set({ treeExpansion }),
  readGroupStyles: async () => (await chrome.storage.local.get('groupStyles')).groupStyles || {},
  writeGroupStyles: groupStyles => chrome.storage.local.set({ groupStyles }),
  updateGroup: (id, data) => chrome.tabGroups.update(id, data),
  preferences: async () => (await chrome.storage.local.get('preferences')).preferences || {},
  savePreferences: preferences => chrome.storage.local.set({ preferences }),
  activate: id => chrome.tabs.update(id, { active: true }),
  focus: id => chrome.windows.update(id, { focused: true }),
  create: (url, windowId) => chrome.tabs.create({ url, windowId, active: false }),
  groups: async () => (await chrome.tabGroups.query({})).map(rememberGroup),
  getGroup: async id => rememberGroup(await chrome.tabGroups.get(id)),
  groupTabs: async groupId => (await chrome.tabs.query({ groupId })).map(compactTab),
  bindings: async () => (await chrome.storage.session.get('folderGroups')).folderGroups || {},
  saveBindings: folderGroups => chrome.storage.session.set({ folderGroups }),
  catalogue: async () => (await chrome.storage.session.get('catalogueTabIds')).catalogueTabIds || [],
  saveCatalogue: catalogueTabIds => chrome.storage.session.set({ catalogueTabIds }),
  group: (tabId, groupId) => chrome.tabs.group({ tabIds: [tabId], ...(groupId === undefined ? {} : { groupId }) }),
  nameGroup: (groupId, title, color = 'grey') => chrome.tabGroups.update(groupId, { title, color, collapsed: false }),
  usesNativeLayout: async () => true,
  readLibrary: async () => (await chrome.storage.local.get('groupLibrary')).groupLibrary || [],
  writeLibrary: groupLibrary => chrome.storage.local.set({ groupLibrary }),
  readLibraryLinks: async () => (await chrome.storage.session.get('groupLibraryLinks')).groupLibraryLinks || {},
  writeLibraryLinks: groupLibraryLinks => chrome.storage.session.set({ groupLibraryLinks }),
  newId: () => crypto.randomUUID(),
  readWorkspace: async () => (await chrome.storage.session.get('workspacePages')).workspacePages || [],
  writeWorkspace: workspacePages => chrome.storage.session.set({ workspacePages }),
  readRecentPages: async () => (await chrome.storage.local.get('recentPages')).recentPages || [],
  writeRecentPages: recentPages => chrome.storage.local.set({ recentPages }),
  readTabAliases: async () => (await chrome.storage.local.get('tabAliases')).tabAliases || {},
  writeTabAliases: tabAliases => chrome.storage.local.set({ tabAliases }),
  readTabOrders: async () => (await chrome.storage.session.get('tabOrders')).tabOrders || {},
  writeTabOrders: tabOrders => chrome.storage.session.set({ tabOrders }),
  remove: id => chrome.tabs.remove(id),
  pin: (id, pinned) => chrome.tabs.update(id, { pinned }),
  move: (id, index) => chrome.tabs.move(id, { index }),
  replaceSearchTab: async (id, url, windowId) => { await searchSource(id, windowId); return chrome.tabs.update(id, { url, active: true }); },
  searchSearchTab: async (id, text, windowId) => { await searchSource(id, windowId); await chrome.search.query({ text, tabId: id }); },
  searchNewTab: async (text, windowId) => {
    const tab = await chrome.tabs.create({ windowId, active: true });
    await chrome.search.query({ text, tabId: tab.id });
  },
};
const service = createService(api);

async function restoreLegacyLayout() {
  const previous = await chrome.storage.local.get(['nativeEnabled', 'nativeMode', 'nativeLayoutMigration']);
  if (previous.nativeEnabled !== false || previous.nativeMode !== 'browser')
    await chrome.storage.local.set({ nativeEnabled: false, nativeMode: 'browser' });
  // One-time upgrade cleanup only. Never scan or inject on each worker wake-up.
  if (previous.nativeLayoutMigration === 1) return;
  await chrome.storage.session.set({ layoutWindows: [] });
  if (await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] })) {
    const tabs = (await chrome.tabs.query({})).filter(tab =>
      !tab.incognito && !tab.discarded && /^https?:/.test(tab.url || ''));
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, tabs.length) }, async () => {
      while (cursor < tabs.length) {
        const tab = tabs[cursor++];
        try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.__lightSidebarSpace?.() }); } catch {}
      }
    }));
  }
  await chrome.storage.local.set({ nativeLayoutMigration: 1 });
}
// One bounded active-page restore; no helper, heartbeat, alarms or keep-alive port.
function initialize(forceRail = false) {
  drawnRail.restore(forceRail).catch(() => {});
  restoreLegacyLayout().catch(() => {}); service.captureGroups().catch(() => {});
}
initialize();
chrome.runtime.onStartup.addListener(() => initialize(true));
chrome.runtime.onInstalled.addListener(() => initialize(true));

async function contextFor(sender, windowId) {
  const tab = Number.isInteger(windowId) ? (await chrome.tabs.query({ active: true, windowId }))[0] :
    sender.tab?.id !== undefined ? await chrome.tabs.get(sender.tab.id) :
    (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab) throw Error('没有可用的Chrome窗口。');
  return { tabId: tab.id, windowId: tab.windowId, incognito: Boolean(tab.incognito), url: tab.url || tab.pendingUrl || '' };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.type === 'panelClosed') return false;
  (async () => {
    if (!message || typeof message !== 'object') throw Error('无效的操作。');
    if (message.type === 'drawnStatus') return drawnRail.status((await contextFor(sender, message.windowId)).windowId);
    if (message.type === 'drawnEnable') {
      const context = await contextFor(sender, message.windowId);
      return drawnRail.enable(await chrome.tabs.get(context.tabId));
    }
    if (message.type === 'drawnDisable') return drawnRail.disable((await contextFor(sender, message.windowId)).windowId);
    if (message.type === 'layoutStatus') return { active: false, width: 0 };
    if (message.type === 'nativeDisable') { await restoreLegacyLayout(); return { enabled: false, mode: 'browser' }; }
    if (message.type === 'nativeEnable') throw Error('已改用Chrome原生标签栏，不再启用自绘浮层。');
    if (message.type === 'nativeStatus') return { enabled: false, connected: false, mode: 'browser' };
    const context = await contextFor(sender, message.windowId);
    // A search page may replace/remove only itself, never a sender-selected tab.
    const fromSearchPage = sender.url === searchPageUrl && sender.tab?.id === context.tabId;
    const options = fromSearchPage ? { reuseSearchTab: true } : {};
    const finish = async result => {
      if (fromSearchPage && Number.isInteger(result?.tabId) && result.tabId !== context.tabId) {
        try { await searchSource(context.tabId, context.windowId); await chrome.tabs.remove(context.tabId); } catch {}
      }
      return result;
    };
    if (message.type === 'snapshot') {
      const snapshot = await service.snapshot(context);
      if (fromSearchPage) snapshot.context.commandTabId = snapshot.tabs.filter(tab => tab.windowId === context.windowId && !tab.incognito && /^https?:/.test(tab.url || tab.pendingUrl || ''))
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0]?.id;
      return snapshot;
    }
    if (message.type === 'navigate') return finish(await service.navigate(message.payload?.text, context, options));
    if (message.type === 'dismissSearchPage') {
      if (!fromSearchPage) throw Error('只允许关闭搜索新页。');
      await searchSource(context.tabId, context.windowId);
      const previous = (await chrome.tabs.query({ windowId: context.windowId })).filter(tab => tab.id !== context.tabId && !tab.incognito)
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
      if (!previous) return { closed: false };
      await chrome.tabs.update(previous.id, { active: true });
      await searchSource(context.tabId, context.windowId); await chrome.tabs.remove(context.tabId); return { closed: true };
    }
    if (message.type === 'open') {
      if (typeof message.payload?.id !== 'string') throw Error('无效的收藏。');
      return finish(await service.open(message.payload.id, context, { ...message.payload, ...options, reuseSearchTab: Boolean(options.reuseSearchTab) }));
    }
    if (message.type === 'openLibrary') {
      if (typeof message.payload?.id !== 'string' || typeof message.payload?.libraryId !== 'string') throw Error('无效的目录页面。');
      return finish(await service.openLibrary(message.payload.libraryId, message.payload.id, context, { ...message.payload, ...options }));
    }
    if (message.type === 'openMany') return service.openMany(message.payload?.items, context);
    if (message.type === 'activate') {
      if (!Number.isInteger(message.payload?.id)) throw Error('无效的页面。');
      return finish(await service.activate(message.payload.id, context));
    }
    if (message.type === 'favoriteAction') return service.favoriteAction(message.payload, context);
    if (message.type === 'openFavorite') return finish(await service.openFavorite(message.payload?.url, context, options));
    if (message.type === 'bulkAction') return service.bulkAction(message.payload, context);
    if (message.type === 'undoAction') return service.undoAction(context);
    if (message.type === 'treeToggle') return service.treeToggle(message.payload, context);
    if (message.type === 'groupAction') return service.groupAction(message.payload, context);
    if (message.type === 'bookmarkAction') return service.bookmarkAction(message.payload, context);
    if (message.type === 'tabAction') return service.tabAction(message.payload, context);
    if (message.type === 'openRecent') return finish(await service.openRecent(message.payload?.url, context, options));
    if (message.type === 'visitWorkspace') return service.visitWorkspace(message.payload?.scope, message.payload?.tabId, await contextFor(sender, message.windowId), message.payload?.title, message.payload?.sourceUrl, message.payload?.peek);
    if (message.type === 'configure') return service.configure(message.payload || {});
    throw Error('不支持的操作。');
  })().then(value => respond({ ok: true, value }), error => respond({ ok: false, error: error.message }));
  return true;
});
// Incremental catalogue work: ordinary tab activation causes no catalogue scan.
chrome.bookmarks.onCreated.addListener(() => { cachedTree = undefined; });
for (const event of ['onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered'])
  chrome.bookmarks[event].addListener(() => { cachedTree = undefined; });
chrome.tabs.onCreated.addListener(tab => { service.captureTab(compactTab(tab)).catch(() => {}); });
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.url || change.title || change.groupId !== undefined) service.captureTab(compactTab(tab)).catch(() => {});
});
chrome.tabGroups.onCreated.addListener(group => { rememberGroup(group); service.captureGroup(group).catch(() => {}); });
chrome.tabGroups.onUpdated.addListener(group => {
  const signature = groupSignature(group);
  if (groupMetadata.get(group.id) === signature) return; // expanding/collapsing is layout, not catalogue data
  rememberGroup(group); service.captureGroup(group).catch(() => {});
});
chrome.tabGroups.onRemoved.addListener(group => { groupMetadata.delete(group.id); service.forgetGroup(group.id)?.catch(() => {}); });
