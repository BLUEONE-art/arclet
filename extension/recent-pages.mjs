import { isPageUrl, normalizeUrl } from './core.mjs';

// Only explicit extension opens/activations. Never reads browser history, keeps
// a bounded URL+timestamp index, and writes only when the user uses a page.
export function createRecentPages(api) {
  let loading, queue = Promise.resolve(), dirty = false;
  const state = () => loading ||= Promise.resolve(api.readRecentPages?.() || []).then(records => {
    const pages = new Map();
    for (const record of (Array.isArray(records) ? records : []).slice(0, 1000)) {
      if (!isPageUrl(record?.url) || !Number.isFinite(record.accessedAt) || record.accessedAt <= 0) continue;
      const url = normalizeUrl(record.url), old = pages.get(url);
      if (!old || old.accessedAt < record.accessedAt) pages.set(url, { url, accessedAt: record.accessedAt });
    }
    return pages;
  }).catch(error => { loading = null; throw error; });
  const ordered = pages => [...pages.values()].sort((a, b) => b.accessedAt - a.accessedAt);
  const transaction = work => {
    const task = queue.catch(() => {}).then(work);
    queue = task.then(() => {}, () => {}); return task;
  };
  return {
    remember(tab) {
      if (tab.incognito || !isPageUrl(tab.url || tab.pendingUrl)) return Promise.resolve();
      return transaction(async () => {
        const pages = await state(), url = normalizeUrl(tab.url || tab.pendingUrl), now = api.now?.() ?? Date.now();
        const old = pages.get(url);
        if (!old || now > old.accessedAt) { pages.set(url, { url, accessedAt: now }); dirty = true; }
        if (pages.size > 1000) {
          const keep = new Set(ordered(pages).slice(0, 1000).map(record => record.url));
          for (const url of pages.keys()) if (!keep.has(url)) pages.delete(url);
        }
        if (dirty) { await api.writeRecentPages?.(ordered(pages)); dirty = false; }
      });
    },
    async entries() { await queue; return ordered(await state()).map(record => ({ ...record })); },
  };
}

export function formatRecentAge(timestamp, now = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '暂无记录';
  const seconds = Math.max(0, (now - timestamp) / 1000);
  if (seconds < 60) return '刚刚';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}小时前`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}天前`;
  if (seconds < 2592000) return `${Math.floor(seconds / 604800)}周前`;
  if (seconds < 31536000) return `${Math.floor(seconds / 2592000)}个月前`;
  return `${Math.floor(seconds / 31536000)}年前`;
}
