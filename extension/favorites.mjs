import { isPageUrl, normalizeUrl } from './core.mjs';
export const FAVORITE_LIMIT = 12;
export function cleanFavorites(value) {
  const seen = new Set();
  return (Array.isArray(value?.items) ? value.items : []).filter(item => {
    const url = normalizeUrl(item?.url); if (!isPageUrl(url) || seen.has(url)) return false; seen.add(url); return true;
  }).slice(0, FAVORITE_LIMIT).map(item => ({ url: normalizeUrl(item.url), title: String(item.title || item.url).slice(0, 120) }));
}
// Saved launchers and live Chrome pins are different lifecycles. Only exact
// current/pending URL matches are redundant; icons, titles, origins and redirect
// parameters are not identities. Keep unmatched saved links in their own fold.
export function favoriteDisplayModel(snapshot) {
  const pinnedUrls = new Set();
  for (const tab of snapshot.tabs || []) {
    if (!tab.pinned || tab.windowId !== snapshot.context.windowId || Boolean(tab.incognito) !== Boolean(snapshot.context.incognito)) continue;
    for (const raw of [tab.url, tab.pendingUrl]) { const url = normalizeUrl(raw); if (url) pinnedUrls.add(url); }
  }
  return cleanFavorites({ items: snapshot.context.incognito ? [] : snapshot.favorites })
    .filter(item => !pinnedUrls.has(item.url));
}
export async function favoriteMutation(api, payload, snapshot) {
  if (snapshot.context.incognito) throw Error('隐身窗口不使用常用入口');
  const state = await api.readFavorites?.() || {}, items = cleanFavorites(state);
  if (payload.action === 'initialize') {
    if (state.initialized) return { initialized: true };
    // Do not clone the Chrome pin bar into persistent launchers. A pin may
    // navigate/login later, while the copied URL stays stale and appears twice.
  } else if (payload.action === 'add') {
    let page;
    if (payload.type === 'bookmark') { page = await api.bookmark(String(payload.id)); }
    else {
      const tab = snapshot.tabs.find(tab => tab.id === payload.tabId && tab.windowId === snapshot.context.windowId && !tab.incognito);
      if (!tab) throw Error('页面已关闭或不在当前窗口');
      const visit = snapshot.workspacePages.find(record => record.tabId === tab.id && record.sourceUrl);
      page = { url: visit?.sourceUrl || tab.url || tab.pendingUrl, title: visit?.title || tab.title };
    }
    if (!isPageUrl(page?.url)) throw Error('只支持HTTP/HTTPS常用入口');
    const url = normalizeUrl(page.url);
    if (!items.some(item => item.url === url)) {
      if (items.length >= FAVORITE_LIMIT) throw Error('最多12个常用入口，请先移除一个');
      items.push({ url, title: String(page.title || url).slice(0, 120) });
    }
  } else {
    const url = normalizeUrl(payload.url), index = items.findIndex(item => item.url === url);
    if (index < 0) throw Error('常用入口已变化');
    if (payload.action === 'remove') items.splice(index, 1);
    else if (payload.action === 'rename') {
      const title = String(payload.title || '').trim(); if (!title || title.length > 120) throw Error('名称须为1至120个字'); items[index].title = title;
    } else if (payload.action === 'reorder') {
      const [item] = items.splice(index, 1), before = items.findIndex(item => item.url === normalizeUrl(payload.beforeUrl));
      items.splice(before < 0 ? items.length : before, 0, item);
    } else throw Error('无效的常用入口操作');
  }
  await api.writeFavorites?.({ initialized: true, items });
  return { favorites: items, label: payload.action === 'remove' ? '已移除常用入口' : payload.action === 'rename' ? '已重命名常用入口' : payload.action === 'reorder' ? '已调整常用顺序' : '已添加常用入口' };
}
