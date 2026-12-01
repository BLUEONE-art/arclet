import { normalizeUrl, isPageUrl } from './core.mjs';
import { prepareSearch, candidatesFor } from './search.mjs';
import { displayName } from './tab-metadata.mjs';
import { workspaceModel } from './workspaces.mjs';
import { navigationItem } from './navigation-model.mjs';
const caches = new WeakMap();
const clean = text => String(text || '').normalize('NFKC').toLocaleLowerCase();

export function globalPages(snapshot, query = '') {
  let items = caches.get(snapshot);
  if (!items) {
    const data = prepareSearch(snapshot), model = workspaceModel(snapshot), byUrl = new Map();
    const recent = new Map((snapshot.recentPages || []).map(record => [normalizeUrl(record.url), record.accessedAt]));
    for (const item of candidatesFor(snapshot, data, '')) {
      if (!isPageUrl(item.url)) continue;
      const tab = item.type === 'tab' ? snapshot.tabs.find(tab => tab.id === item.id) : null;
      const record = tab ? snapshot.workspacePages?.find(record => record.tabId === tab.id && record.sourceUrl) : null;
      const url = normalizeUrl(record?.sourceUrl || item.url), existing = byUrl.get(url);
      if (existing?.type === 'tab' && (item.type !== 'tab' || existing.windowId === snapshot.context.windowId)) continue;
      const folder = item.folderId ? model.byScope.get('f:' + item.folderId) : null;
      const group = tab && tab.groupId >= 0 ? model.byScope.get('g:' + tab.groupId) : null;
      const title = tab ? displayName(snapshot, tab) || record?.title || item.searchTitle || tab.title || url : snapshot.tabAliases?.[url] || item.title;
      byUrl.set(url, { ...item, title, sourceUrl: url, workspaceScope: folder?.key || group?.key || (item.libraryId ? 'l:' + item.libraryId : null),
        accessedAt: Math.max(recent.get(url) || 0, tab?.lastAccessed || 0), _text: clean(item._text + ' ' + title) });
    }
    for (const favorite of snapshot.context.incognito ? [] : snapshot.favorites || []) {
      const url = normalizeUrl(favorite.url); if (!url || byUrl.has(url)) continue;
      byUrl.set(url, { type: 'favorite', url, title: favorite.title, sourceUrl: url, accessedAt: recent.get(url) || 0, detail: '常用入口', _text: clean(favorite.title + ' ' + url) });
    }
    for (const record of snapshot.context.incognito ? [] : snapshot.recentPages || []) {
      const url = normalizeUrl(record.url); if (!url || byUrl.has(url)) continue;
      const title = snapshot.tabAliases?.[url] || url;
      byUrl.set(url, { type: 'recent', url, title, sourceUrl: url, accessedAt: record.accessedAt, detail: '最近页面', _text: clean(title + ' ' + url) });
    }
    items = [...byUrl.values()]; caches.set(snapshot, items);
  }
  const words = clean(query).trim().split(/\s+/).filter(Boolean);
  return items.filter(item => words.every(word => item._text.includes(word))).sort((a, b) =>
    (Number(b.type === 'tab') - Number(a.type === 'tab')) || b.accessedAt - a.accessedAt).slice(0, 80);
}

export function palettePages(snapshot, query = '') {
  const pages = globalPages(snapshot, query).slice(0, query.trim() ? 30 : 8);
  const intent = navigationItem(query);
  if (!intent) return pages;
  if (intent.type === 'url' && pages.some(page => normalizeUrl(page.url) === intent.url)) return pages;
  return pages.length ? [...pages, intent] : [intent];
}

export function commandItems(snapshot, query, tabId = snapshot.context.tabId) {
  const tab = snapshot.tabs.find(tab => tab.id === tabId && tab.windowId === snapshot.context.windowId && !tab.incognito && isPageUrl(tab.url || tab.pendingUrl));
  if (!tab) return [];
  const text = String(query || '').replace(/^\s*>\s*/, '').trim(), model = workspaceModel(snapshot);
  const base = [
    { title: '重命名', detail: '只改侧栏显示名', action: 'edit-name', tabId },
    { title: tab.pinned ? '取消固定' : '固定', action: tab.pinned ? 'unpin' : 'pin', tabId },
    { title: '关闭', detail: '关闭此页面，保留收藏入口', action: 'close', tabId },
  ];
  const rename = /^(?:重命名|rename)\s+(.+)$/i.exec(text);
  if (rename) return [{ title: '重命名为 ' + rename[1], action: 'rename', titleValue: rename[1], tabId }];
  const moves = model.entries.map(entry => ({ title: '移到 ' + entry.title, detail: '移动当前页面，不打开整组', action: 'move', tabId, scope: entry.key }));
  const current = model.entries.find(entry => entry.tabs.some(page => page.id === tabId));
  if (current && current.scopes.some(scope => snapshot.tabOrders?.[scope])) base.push({ title: '恢复最近优先', action: 'recent', scope: current.key, tabId });
  const words = clean(text).split(/\s+/).filter(Boolean);
  const moveQuery = /^(?:移到|移动|move)\s*(.*)$/i.exec(text);
  const list = moveQuery ? moves.filter(item => clean(item.title).includes(clean(moveQuery[1]))) : [...base, ...moves];
  return list.filter(item => moveQuery || words.every(word => clean(item.title + ' ' + (item.detail || '')).includes(word))).slice(0, 80);
}
