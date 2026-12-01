export const DEFAULTS = Object.freeze({
  theme: 'rose', width: 280, pinnedIds: [], expandedIds: [],
  includeOther: false, hover: true,
});

export function normalizeUrl(value) {
  try { return new URL(value).href; } catch { return ''; }
}

export function isPageUrl(value) {
  try { return ['https:', 'http:'].includes(new URL(value).protocol); }
  catch { return false; }
}

export function matchingTab(tabs, url, context = {}) {
  const target = normalizeUrl(url);
  if (!target) return null;
  const matches = tabs.filter(tab =>
    Boolean(tab.incognito) === Boolean(context.incognito) &&
    [tab.url, tab.pendingUrl].some(value => value && normalizeUrl(value) === target));
  return matches.find(tab => tab.id === context.tabId) ||
    matches.find(tab => tab.windowId === context.windowId && tab.active) ||
    matches.find(tab => tab.windowId === context.windowId) || matches[0] || null;
}

export function buildIndex(tree, includeOther = false) {
  const nodes = new Map(), paths = new Map(), parents = new Map(), all = [];
  function visit(node, path = [], parent = null) {
    if (!node || nodes.has(String(node.id))) return;
    nodes.set(String(node.id), node);
    paths.set(String(node.id), path);
    parents.set(String(node.id), parent);
    all.push(node);
    const next = node.title ? path.concat(node.title) : path;
    for (const child of node.children || []) visit(child, next, String(node.id));
  }
  for (const root of tree || []) visit(root);
  const top = (tree || []).flatMap(root => root.children || []);
  let roots = includeOther ? top : all.filter(node => node.folderType === 'bookmarks-bar');
  if (!roots.length) roots = top.filter(node =>
    String(node.id) === '1' || /^(书签栏|Bookmarks Bar)$/i.test(node.title || ''));
  if (!roots.length) roots = top;
  const children = roots.flatMap(root => root.children || []);
  const bookmarks = [], visibleIds = new Set();
  function collect(node) {
    if (visibleIds.has(String(node.id))) return;
    visibleIds.add(String(node.id));
    if (typeof node.url === 'string') bookmarks.push(node);
    for (const child of node.children || []) collect(child);
  }
  children.forEach(collect);
  return { nodes, paths, parents, children, bookmarks, visibleIds };
}

export function folderBookmarks(index, id) {
  if (!id) return index.bookmarks;
  const folder = index.nodes.get(String(id));
  if (!folder || !index.visibleIds.has(String(id))) return [];
  const result = [];
  function walk(node) {
    if (typeof node.url === 'string') result.push(node);
    for (const child of node.children || []) walk(child);
  }
  walk(folder);
  return result;
}

const clean = value => String(value || '').normalize('NFKC').toLocaleLowerCase().trim();

export function searchBookmarks(index, query, scopeId = null, limit = 200) {
  const phrase = clean(query), words = phrase.split(/\s+/).filter(Boolean);
  const scored = folderBookmarks(index, scopeId).map((node, position) => {
    const title = clean(node.title), url = clean(node.url);
    if (!words.every(word => (title + ' ' + url).includes(word))) return null;
    let score = 0;
    if (phrase && title === phrase) score += 100;
    else if (phrase && title.startsWith(phrase)) score += 60;
    else if (phrase && title.includes(phrase)) score += 40;
    score += words.filter(word => title.includes(word)).length * 10;
    return { node, score, position };
  }).filter(Boolean);
  scored.sort((a, b) => b.score - a.score || a.position - b.position);
  return { total: scored.length, results: scored.slice(0, limit).map(item => item.node) };
}

export function sanitizeSettings(current, patch) {
  const next = { ...DEFAULTS };
  for (const source of [current, patch]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    patch = source;
    if (['rose', 'dark', 'system'].includes(patch.theme)) next.theme = patch.theme;
    if (Number.isFinite(patch.width)) next.width = Math.max(240, Math.min(340, patch.width));
    for (const key of ['hover', 'includeOther']) {
      if (typeof patch[key] === 'boolean') next[key] = patch[key];
    }
    for (const key of ['pinnedIds', 'expandedIds']) {
      if (Array.isArray(patch[key])) next[key] = [...new Set(patch[key].filter(id => typeof id === 'string'))]
        .slice(0, key === 'pinnedIds' ? 12 : 500);
    }
  }
  return next;
}
