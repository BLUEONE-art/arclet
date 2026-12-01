import { buildIndex, folderBookmarks, normalizeUrl } from './core.mjs';
const clean = value => String(value || '').normalize('NFKC').toLocaleLowerCase();
const prepared = new WeakMap();

export function prepareSearch(snapshot) {
  if (prepared.has(snapshot)) return prepared.get(snapshot);
  const index = buildIndex(snapshot.tree, true);
  const data = { index, folders: [...index.nodes.values()].filter(node => !node.url && index.visibleIds.has(String(node.id))),
    groups: snapshot.groups || [], libraries: snapshot.context.incognito ? [] : snapshot.library || [] };
  const value = { ...data, scope: null, candidates: null };
  prepared.set(snapshot, value); return value;
}
export function candidatesFor(snapshot, data, scope) {
  // Retain only one scope's candidates; switching among large folders cannot grow a cache indefinitely.
  if (data.scope === scope) return data.candidates;
  const { index, folders, groups, libraries } = data;
  const folderId = scope.startsWith('f:') ? scope.slice(2) : null;
  const group = scope.startsWith('g:') ? groups.find(item => item.id === Number(scope.slice(2))) : null;
  const library = scope.startsWith('l:') ? libraries.find(entry => entry.id === scope.slice(2)) : null;
  let bookmarks = scope.startsWith('l:') ? [] : folderId ? folderBookmarks(index, folderId) : index.bookmarks;
  if (scope.startsWith('g:')) {
    const matching = folders.filter(folder => folder.title === group?.title);
    bookmarks = matching.length === 1 && !group?.shared ? folderBookmarks(index, String(matching[0].id)) : [];
  }
  const byUrl = new Map();
  for (const node of bookmarks) {
    const url = normalizeUrl(node.url);
    if (!byUrl.has(url)) byUrl.set(url, []);
    byUrl.get(url).push(node);
  }
  const urls = new Set([...byUrl.keys(), ...(library?.pages || []).map(page => normalizeUrl(page.url))]);
  const tabs = (snapshot.tabs || []).filter(tab =>
    Boolean(tab.incognito) === Boolean(snapshot.context.incognito) &&
    (!(folderId || scope.startsWith('l:')) || urls.has(normalizeUrl(tab.url || tab.pendingUrl)) ||
      snapshot.workspacePages?.some(record => record.tabId === tab.id && record.scope === scope && urls.has(normalizeUrl(record.sourceUrl)))) &&
    (!scope.startsWith('g:') || (group && tab.groupId === group.id)));
  const openUrls = new Set(), candidates = [], nativeById = new Map(groups.map(group => [group.id, group]));
  function add(item) {
    candidates.push({ ...item, _title: clean(item.title),
      _text: clean(item.title + ' ' + item.url + ' ' + item.detail + ' ' + (item.search || '')) });
  }
  for (const tab of tabs) {
    const url = tab.url || tab.pendingUrl || '', key = normalizeUrl(url);
    // Directory entries represent URLs, not every duplicate open tab.
    if (scope.startsWith('l:') && openUrls.has(key)) continue;
    openUrls.add(key);
    const native = nativeById.get(tab.groupId), related = byUrl.get(key) || [];
    add({ type: 'tab', id: tab.id, title: tab.title || url, searchTitle: related[0]?.title, url,
      detail: native?.title || '未分组', color: native?.color,
      search: related.map(node => node.title + ' ' + index.paths.get(String(node.id)).join(' ')).join(' '),
      windowId: tab.windowId });
  }
  const seenBookmarks = new Set();
  for (const node of bookmarks) {
    const key = normalizeUrl(node.url);
    if (openUrls.has(key) || seenBookmarks.has(key)) continue;
    seenBookmarks.add(key);
    const parent = folderId || index.parents.get(String(node.id));
    add({ type: 'bookmark', id: String(node.id), title: node.title || node.url, url: node.url,
      folderId: index.visibleIds.has(parent) ? parent : null, groupId: group?.id,
      detail: (index.paths.get(String(node.id)) || []).slice(1).join(' / ') || index.paths.get(String(node.id))?.[0] || '书签栏' });
  }
  const recorded = library ? [library] : scope ? [] : libraries;
  const candidateUrls = new Set(candidates.map(item => normalizeUrl(item.url)));
  for (const entry of recorded) for (const page of entry.pages) {
    const url = normalizeUrl(page.url);
    if (candidateUrls.has(url)) continue;
    add({ type: 'library', id: page.id, libraryId: entry.id, title: page.title || page.url,
      url: page.url, color: entry.color, detail: entry.title + ' · 本机目录' });
    candidateUrls.add(url);
  }
  data.scope = scope; data.candidates = candidates; return candidates;
}
export function searchPages(snapshot, query = '', scope = '') {
  const data = prepareSearch(snapshot), candidates = candidatesFor(snapshot, data, scope);
  const phrase = clean(query).trim(), words = phrase.split(/\s+/).filter(Boolean);
  const buckets = new Map(), limit = 150; let total = 0;
  for (const item of candidates) {
    if (!words.every(word => item._text.includes(word))) continue;
    total++;
    const score = (item._title.startsWith(phrase) ? 20 : 0) +
      (item.type === 'tab' ? 10 : 0) + (item.windowId === snapshot.context.windowId ? 2 : 0);
    if (!buckets.has(score)) buckets.set(score, []);
    if (buckets.get(score).length < limit) buckets.get(score).push(item);
  }
  const items = [...buckets.keys()].sort((a, b) => b - a).flatMap(score => buckets.get(score)).slice(0, limit);
  return { index: data.index, folders: data.folders, groups: data.groups, libraries: data.libraries, total, items };
}
