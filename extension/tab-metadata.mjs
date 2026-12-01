import { isPageUrl, normalizeUrl } from './core.mjs';

export function displayName(snapshot, tab) {
  const records = snapshot.workspacePages || [];
  const source = records.find(record => record.tabId === tab.id && record.sourceUrl)?.sourceUrl;
  const aliases = snapshot.tabAliases || {};
  return aliases[normalizeUrl(source)] || aliases[normalizeUrl(tab.url || tab.pendingUrl)] || '';
}

// Names survive a browser restart; tab ordering is session-scoped because tab
// ids are not stable between sessions. No polling or writes during rendering.
export function createTabMetadata(api) {
  let loading, queue = Promise.resolve(), dirtyNames = false, dirtyOrder = false;
  const state = () => loading ||= Promise.all([api.readTabAliases?.() || {}, api.readTabOrders?.() || {}]).then(([names, order]) => ({
    names: Object.fromEntries(Object.entries(names || {}).filter(([url, title]) => isPageUrl(url) && typeof title === 'string').slice(-1000)),
    order: Object.fromEntries(Object.entries(order || {}).filter(([scope, ids]) => typeof scope === 'string' && Array.isArray(ids)).slice(-200)),
  })).catch(error => { loading = null; throw error; });
  const transact = work => { const task = queue.catch(() => {}).then(work); queue = task.then(() => {}, () => {}); return task; };
  const flush = async value => {
    if (dirtyNames) { await api.writeTabAliases?.(value.names); dirtyNames = false; }
    if (dirtyOrder) { await api.writeTabOrders?.(value.order); dirtyOrder = false; }
  };
  return {
    reset() { loading = null; dirtyNames = false; dirtyOrder = false; },
    rename(urls, title) {
      if (typeof title !== 'string' || title.trim().length > 120) throw Error('名称最多120字');
      return transact(async () => {
        const value = await state();
        for (const url of new Set(urls.filter(isPageUrl).map(normalizeUrl))) {
          if (title.trim()) value.names[url] = title.trim(); else delete value.names[url];
        }
        value.names = Object.fromEntries(Object.entries(value.names).slice(-1000)); dirtyNames = true; await flush(value);
      });
    },
    reorder(scope, ids) {
      return transact(async () => {
        const value = await state();
        if (ids === null) delete value.order[scope];
        else value.order[scope] = [...new Set(ids)].slice(0, 2000);
        value.order = Object.fromEntries(Object.entries(value.order).slice(-200)); dirtyOrder = true; await flush(value);
      });
    },
    async snapshot(tabs) {
      await queue;
      const value = await state(), live = new Set(tabs.map(tab => tab.id));
      return { tabAliases: { ...value.names }, tabOrders: Object.fromEntries(Object.entries(value.order).map(([scope, ids]) => [scope, ids.filter(id => live.has(id))])) };
    },
  };
}
