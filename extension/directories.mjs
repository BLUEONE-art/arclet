import { folderBookmarks } from './core.mjs';
import { prepareSearch } from './search.mjs';
const clean = value => String(value || '').normalize('NFKC').toLocaleLowerCase();
const cache = new WeakMap();

// Directory navigation is read-only. Opening pages is a separate explicit action.
export function searchDirectories(snapshot, query = '') {
  let entries = cache.get(snapshot);
  if (!entries) {
    const data = prepareSearch(snapshot), text = new WeakMap();
    const pageText = page => {
      if (!text.has(page)) text.set(page, clean((page.title || '') + ' ' + (page.url || page.pendingUrl || '')));
      return text.get(page);
    };
    entries = [];
    const add = (scope, title, source, pages, color) => entries.push({ scope, title, source, color,
      count: pages.length, _name: clean(title), _pages: pages.map(pageText) });
    for (const entry of data.libraries) add('l:' + entry.id, entry.title, '本机已记录 · 按需打开', entry.pages, entry.color);
    for (const folder of data.folders) {
      const pages = folderBookmarks(data.index, folder.id);
      if (!pages.length) continue;
      const title = [...data.index.paths.get(String(folder.id)).slice(1), folder.title].filter(Boolean).join(' / ');
      add('f:' + folder.id, title, '书签目录 · 按需打开', pages);
    }
    for (const group of data.groups) {
      // Already recorded groups have a richer directory, so don't list another identical working set.
      if (data.libraries.some(entry => entry.title === group.title)) continue;
      const pages = snapshot.tabs.filter(tab => tab.groupId === group.id);
      add('g:' + group.id, group.title || '未命名分组', '当前已打开 · 只切换页面', pages, group.color);
    }
    cache.set(snapshot, entries);
  }
  const words = clean(query).trim().split(/\s+/).filter(Boolean);
  return entries.flatMap(entry => {
    const nameMatch = words.every(word => entry._name.includes(word));
    const matches = words.length ? entry._pages.filter(text => words.every(word => (entry._name + ' ' + text).includes(word))).length : entry.count;
    return nameMatch || matches ? [{ scope: entry.scope, title: entry.title, source: entry.source,
      count: entry.count, color: entry.color, matches: words.length ? matches : null,
      pageQuery: words.length && !nameMatch ? query : '' }] : [];
  });
}
