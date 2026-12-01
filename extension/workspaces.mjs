import { folderBookmarks, normalizeUrl } from './core.mjs';
import { candidatesFor, prepareSearch } from './search.mjs';
import { displayName } from './tab-metadata.mjs';
const prepared = new WeakMap();
const searches = new WeakMap();
const recentIndexes = new WeakMap();
const accessTime = value => Number.isFinite(value) && value > 0 ? value : 0;
function recentIndex(snapshot) {
  if (recentIndexes.has(snapshot)) return recentIndexes.get(snapshot);
  const index = new Map();
  if (!snapshot.context.incognito) for (const page of snapshot.recentPages || []) {
    const key = normalizeUrl(page.url);
    index.set(key, Math.max(index.get(key) || 0, accessTime(page.accessedAt)));
  }
  for (const tab of snapshot.tabs || []) {
    if (Boolean(tab.incognito) !== Boolean(snapshot.context.incognito)) continue;
    const time = accessTime(tab.lastAccessed), key = normalizeUrl(tab.url || tab.pendingUrl);
    index.set(key, Math.max(index.get(key) || 0, time));
  }
  recentIndexes.set(snapshot, index); return index;
}

// Intern subtree identities rather than concatenate nested JSON recursively:
// exact imported copies share one display entry without deleting any bookmark.
function folderIdentities(index) {
  const identities = new Map(), interned = new Map();
  const intern = key => { if (!interned.has(key)) interned.set(key, interned.size); return interned.get(key); };
  const visit = node => {
    const key = String(node.id); if (identities.has(key)) return identities.get(key);
    const signature = node.url ? ['page', node.title || '', normalizeUrl(node.url) || node.url] :
      ['folder', node.title || '', (node.children || []).map(visit).sort((a, b) => a - b)];
    const identity = intern(JSON.stringify(signature)); identities.set(key, identity); return identity;
  };
  for (const node of index.nodes.values()) visit(node);
  return identities;
}
function folderRank(index, folder) {
  let node = folder, depth = 0, inBar = false;
  while (node) {
    if (node.folderType === 'bookmarks-bar' || String(node.id) === '1') inBar = true;
    node = index.nodes.get(index.parents.get(String(node.id))); depth++;
  }
  return [Number(!inBar), depth];
}

export function workspaceModel(snapshot) {
  if (prepared.has(snapshot)) return prepared.get(snapshot);
  const index = prepareSearch(snapshot).index, folders = [...index.nodes.values()].filter(node => !node.url && index.visibleIds.has(String(node.id)));
  const identities = folderIdentities(index), independentBindings = new Map();
  for (const [key, id] of Object.entries(snapshot.folderGroups || {})) {
    const group = snapshot.groups?.find(group => group.id === id); if (!group) continue;
    const folderId = key.startsWith(group.windowId + ':') ? key.slice(String(group.windowId).length + 1) :
      key.endsWith(':' + group.windowId) ? key.slice(0, -String(group.windowId).length - 1) : null;
    const identity = identities.get(folderId); if (identity === undefined) continue;
    if (!independentBindings.has(identity)) independentBindings.set(identity, new Set());
    independentBindings.get(identity).add(group.windowId + ':' + group.id);
  }
  const protectedFolder = folder => snapshot.groupStyles?.['f:' + folder.id]?.independent || independentBindings.get(identities.get(String(folder.id)))?.size > 1;
  const canonicalFolders = new Map(folders.map(folder => [String(folder.id), folder])), anchors = new Map();
  const aliasBranch = (copy, canonical) => {
    if (protectedFolder(copy) || protectedFolder(canonical)) return;
    canonicalFolders.set(String(copy.id), canonical);
    const children = new Map();
    for (const child of canonical.children || []) if (!child.url) {
      const identity = identities.get(String(child.id)); if (!children.has(identity)) children.set(identity, []); children.get(identity).push(child);
    }
    for (const child of copy.children || []) if (!child.url) {
      const match = children.get(identities.get(String(child.id)))?.shift(); if (match) aliasBranch(child, match);
    }
  };
  // Only complete top-level branch copies are deduplicated. Two I18N/CN
  // folders under different real parents must keep their own hierarchy.
  const ranked = [...folders].sort((a, b) => { const x = folderRank(index, a), y = folderRank(index, b); return x[0] - y[0] || x[1] - y[1]; });
  for (const folder of ranked) {
    if (protectedFolder(folder)) continue;
    const parent = index.nodes.get(index.parents.get(String(folder.id)));
    if (index.parents.get(String(parent?.id)) === '0') {
      const identity = identities.get(String(folder.id));
      if (!anchors.has(identity)) anchors.set(identity, folder);
    }
  }
  for (const folder of ranked) {
    const anchor = anchors.get(identities.get(String(folder.id)));
    if (anchor && anchor !== folder && canonicalFolders.get(String(folder.id)) === folder) aliasBranch(folder, anchor);
  }
  const library = snapshot.context.incognito ? [] : snapshot.library || [], entries = [], byScope = new Map();
  for (const folder of folders) {
    if (canonicalFolders.get(String(folder.id)) !== folder) continue;
    const pages = folderBookmarks(index, folder.id);
    const entry = { key: 'f:' + folder.id, title: folder.title || '未命名目录', scopes: ['f:' + folder.id],
      folderId: String(folder.id), folderIds: [String(folder.id)], directUrls: new Set((folder.children || []).filter(node => node.url).map(node => normalizeUrl(node.url))), parentId: index.parents.get(String(folder.id)), groupIds: [], color: 'purple', aliases: new Map() };
    for (const page of pages) if (!entry.aliases.has(normalizeUrl(page.url))) entry.aliases.set(normalizeUrl(page.url), page.title || page.url);
    entries.push(entry); byScope.set(entry.key, entry);
  }
  for (const folder of folders) {
    const canonical = canonicalFolders.get(String(folder.id)), entry = byScope.get('f:' + canonical?.id);
    if (!entry) continue;
    const scope = 'f:' + folder.id;
    if (!entry.scopes.includes(scope)) entry.scopes.push(scope);
    if (!entry.folderIds.includes(String(folder.id))) entry.folderIds.push(String(folder.id));
    byScope.set(scope, entry);
  }
  for (const lib of library) {
    const matches = entries.filter(entry => entry.title === lib.title && lib.pages.some(page => entry.aliases.has(normalizeUrl(page.url))));
    const unique = library.filter(other => other.title === lib.title).length === 1;
    const mappedFolder = snapshot.libraryFolders?.[lib.id];
    const explicitlyMapped = Object.prototype.hasOwnProperty.call(snapshot.libraryFolders || {}, lib.id);
    if (explicitlyMapped && !byScope.has('f:' + mappedFolder)) continue;
    let entry = mappedFolder ? byScope.get('f:' + mappedFolder) : matches.length === 1 && unique ? matches[0] : null;
    if (!entry) { entry = { key: 'l:' + lib.id, title: lib.title, scopes: [], parentId: null, groupIds: [], color: lib.color, aliases: new Map() }; entries.push(entry); }
    entry.scopes.push('l:' + lib.id); entry.color = lib.color; byScope.set('l:' + lib.id, entry);
  }
  for (const group of snapshot.groups || []) {
    const linked = snapshot.libraryLinks?.[String(group.id)];
    let entry = linked ? byScope.get('l:' + linked) : null;
    const bound = Object.entries(snapshot.folderGroups || {}).find(([key, id]) => id === group.id &&
      (key.startsWith(group.windowId + ':') || key.endsWith(':' + group.windowId)));
    if (bound) {
      const folder = byScope.get('f:' + (bound[0].startsWith(group.windowId + ':') ? bound[0].slice(String(group.windowId).length + 1) : bound[0].split(':')[0]));
      if (folder) {
        if (entry && entry !== folder) {
          folder.scopes.push(...entry.scopes.filter(scope => !folder.scopes.includes(scope)));
          for (const scope of entry.scopes) byScope.set(scope, folder);
          entries.splice(entries.indexOf(entry), 1);
        }
        entry = folder;
      }
    }
    if (!entry) {
      const members = snapshot.tabs.filter(tab => tab.groupId === group.id);
      const matches = entries.filter(entry => entry.title === group.title && members.some(tab => entry.aliases.has(normalizeUrl(tab.url || tab.pendingUrl))));
      if (matches.length === 1 && !group.shared && !matches[0].groupIds.length) entry = matches[0];
    }
    if (!entry) { entry = { key: 'g:' + group.id, title: group.title || '未命名分组', scopes: ['g:' + group.id],
      groupIds: [], parentId: null, color: group.color, aliases: new Map() }; entries.push(entry); }
    entry.groupIds.push(group.id); byScope.set('g:' + group.id, entry);
    if (!entry.scopes.includes('g:' + group.id)) entry.scopes.push('g:' + group.id);
  }
  const liveTabs = snapshot.tabs.filter(tab => tab.windowId === snapshot.context.windowId && !tab.pinned && !tab.incognito);
  const remembered = new Map();
  for (const record of snapshot.workspacePages || []) {
    if (!remembered.has(record.tabId)) remembered.set(record.tabId, new Set());
    remembered.get(record.tabId).add(record.scope);
  }
  const used = new Set(), recent = recentIndex(snapshot);
  const nativeOwners = new Map(entries.flatMap(entry => entry.groupIds.map(id => [id, entry])));
  for (const entry of entries) {
    // The Chrome tab list is the source of truth, including restored/background
    // tabs never clicked through this extension. A remembered source is only a
    // fallback for ungrouped tabs, not authority to undo an external group move.
    entry.tabs = liveTabs.filter(tab => nativeOwners.has(tab.groupId) ? nativeOwners.get(tab.groupId) === entry :
      entry.scopes.some(scope => remembered.get(tab.id)?.has(scope)));
    entry.tabs = entry.tabs.map(tab => {
      const record = snapshot.workspacePages?.find(record => record.tabId === tab.id && entry.scopes.includes(record.scope));
      return { ...tab, displayTitle: displayName(snapshot, tab) || entry.aliases.get(normalizeUrl(tab.url || tab.pendingUrl)) || record?.title || tab.title || tab.url,
        accessedAt: Math.max(accessTime(tab.lastAccessed), recent.get(normalizeUrl(record?.sourceUrl || tab.url || tab.pendingUrl)) || 0) };
    }).sort((a, b) => b.accessedAt - a.accessedAt);
    const order = snapshot.tabOrders?.[entry.key] || entry.scopes.map(scope => snapshot.tabOrders?.[scope]).find(Boolean);
    if (order) {
      const rank = new Map(order.map((id, i) => [id, i]));
      entry.tabs.sort((a, b) => (rank.get(a.id) ?? 2000) - (rank.get(b.id) ?? 2000));
    }
    entry.tabs.forEach(tab => used.add(tab.id));
    entry.style = snapshot.groupStyles?.[entry.key] || entry.scopes.map(scope => snapshot.groupStyles?.[scope]).find(Boolean) || {};
    if (entry.style.color) entry.color = entry.style.color;
    entry.children = [];
    entry.searchSnapshot = null;
  }
  // Parent-scope visits from hover search still belong to the most specific
  // child directory. Route only chosen/live pages; never import closed links.
  const parentEntries = new Map(entries.filter(entry => entry.folderId).flatMap(entry => entry.folderIds.map(id => [id, entry])));
  const ancestors = entry => { const chain = new Set(); let current = entry; while (current && !chain.has(current)) { chain.add(current); current = parentEntries.get(current.parentId); } return chain; };
  const ancestorsByEntry = new Map(entries.map(entry => [entry, ancestors(entry)]));
  const chosen = new Map();
  for (const entry of entries) for (const tab of entry.tabs) {
    if (!chosen.has(tab.id)) chosen.set(tab.id, []); chosen.get(tab.id).push(entry);
  }
  const ownerByTab = new Map();
  for (const [id, sources] of chosen) {
    const tab = liveTabs.find(tab => tab.id === id);
    const record = snapshot.workspacePages?.find(record => record.tabId === id && record.sourceUrl);
    const url = normalizeUrl(record?.sourceUrl || tab?.url || tab?.pendingUrl);
    const direct = entries.filter(entry => entry.directUrls?.has(url) && sources.some(source => ancestorsByEntry.get(entry).has(source)));
    const directSources = direct.filter(entry => sources.includes(entry));
    const candidates = directSources.length ? directSources : direct.length ? direct : sources;
    const deepest = Math.max(...candidates.map(entry => ancestorsByEntry.get(entry).size));
    const matches = candidates.filter(entry => ancestorsByEntry.get(entry).size === deepest);
    // Ambiguous unrelated copies remain under the recorded source, not guessed.
    ownerByTab.set(id, matches.length === 1 ? matches[0] : sources[0]);
  }
  const selectedTabs = new Map(entries.flatMap(entry => entry.tabs.map(tab => [tab.id, tab])));
  for (const entry of entries) {
    entry.tabs = [...ownerByTab].filter(([, owner]) => owner === entry).map(([id]) => {
      const tab = selectedTabs.get(id);
      return { ...tab, displayTitle: displayName(snapshot, tab) || entry.aliases.get(normalizeUrl(snapshot.workspacePages?.find(record => record.tabId === id && record.sourceUrl)?.sourceUrl || tab.url || tab.pendingUrl)) || tab.displayTitle };
    }).sort((a, b) => b.accessedAt - a.accessedAt);
    const order = snapshot.tabOrders?.[entry.key] || entry.scopes.map(scope => snapshot.tabOrders?.[scope]).find(Boolean);
    if (order) { const rank = new Map(order.map((id, i) => [id, i])); entry.tabs.sort((a, b) => (rank.get(a.id) ?? 2000) - (rank.get(b.id) ?? 2000)); }
  }
  const byFolder = parentEntries;
  const roots = [];
  for (const entry of entries) {
    const parent = byFolder.get(entry.parentId);
    if (parent && parent !== entry) parent.children.push(entry); else roots.push(entry);
  }
  const pinned = snapshot.tabs.filter(tab => tab.pinned && tab.windowId === snapshot.context.windowId).map(tab => ({ ...tab, displayTitle: displayName(snapshot, tab) || tab.title }));
  const value = { entries, roots, byScope, pinned,
    other: liveTabs.filter(tab => !used.has(tab.id)).map(tab => ({ ...tab, displayTitle: displayName(snapshot, tab) || tab.title })).sort((a, b) => accessTime(b.lastAccessed) - accessTime(a.lastAccessed)) };
  prepared.set(snapshot, value); return value;
}

export function searchWorkspace(snapshot, entry, query = '') {
  let cache = searches.get(snapshot);
  if (!cache || cache.key !== entry.key) {
    const byUrl = new Map(), data = prepareSearch(snapshot), recent = recentIndex(snapshot);
    for (const scope of entry.scopes) for (const item of candidatesFor(snapshot, data, scope)) {
      const visit = item.type === 'tab' ? snapshot.workspacePages?.find(record => record.tabId === item.id && entry.scopes.includes(record.scope)) : null;
      const url = normalizeUrl(visit?.sourceUrl || item.url); if (!url) continue;
      const existing = byUrl.get(url);
      if (!existing || (item.type === 'tab' && item.windowId === snapshot.context.windowId)) {
        const title = snapshot.tabAliases?.[url] || entry.aliases.get(url) || visit?.title || item.title;
        byUrl.set(url, { ...item, title, workspaceScope: scope, accessedAt: recent.get(url) || 0,
          _text: item._text + ' ' + (visit?.sourceUrl || '') + ' ' + title.normalize('NFKC').toLocaleLowerCase() });
      }
    }
    cache = { key: entry.key, items: [...byUrl.values()].sort((a, b) => b.accessedAt - a.accessedAt) }; searches.set(snapshot, cache);
  }
  const words = String(query).normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = [];
  for (const item of cache.items) {
    if (words.every(word => item._text.includes(word))) results.push(item);
    if (results.length === 80) break;
  }
  return results;
}

export function createWorkspaceVisits(api) {
  let queue = Promise.resolve(), loading, dirty = false;
  const state = () => loading ||= Promise.resolve(api.readWorkspace?.() || []).then(value =>
    (Array.isArray(value) ? value : []).filter(entry => typeof entry.scope === 'string' && Number.isInteger(entry.tabId)).slice(-2000))
    .catch(error => { loading = null; throw error; });
  const flush = async entries => { if (dirty) { await api.writeWorkspace?.(entries); dirty = false; } };
  const transaction = work => { const task = queue.catch(() => {}).then(work); queue = task.then(() => {}, () => {}); return task; };
  return {
    reset() { loading = null; dirty = false; },
    remember(scope, tab) {
      if (tab.incognito || !Number.isInteger(tab.id)) return Promise.resolve();
      return transaction(async () => {
        const entries = await state();
        const existing = entries.find(entry => entry.scope === scope && entry.tabId === tab.id);
        if (!existing) {
          entries.push({ scope, tabId: tab.id, ...(tab.workspaceTitle ? { title: tab.workspaceTitle } : {}),
            ...(tab.workspaceUrl ? { sourceUrl: tab.workspaceUrl } : {}), ...(typeof tab.workspacePeek === 'boolean' ? { peek: tab.workspacePeek } : {}) }); dirty = true;
          if (entries.length > 2000) entries.splice(0, entries.length - 2000);
        } else {
          if (typeof tab.workspacePeek === 'boolean' && existing.peek !== tab.workspacePeek) { existing.peek = tab.workspacePeek; dirty = true; }
          if (tab.workspaceTitle && existing.title !== tab.workspaceTitle) { existing.title = tab.workspaceTitle; dirty = true; }
          if (tab.workspaceUrl && existing.sourceUrl !== tab.workspaceUrl) { existing.sourceUrl = tab.workspaceUrl; dirty = true; }
        }
        await flush(entries);
      });
    },
    transfer(scope, tab) {
      return transaction(async () => {
        const entries = await state(), old = entries.find(record => record.tabId === tab.id);
        const next = entries.filter(record => record.tabId !== tab.id);
        next.push({ ...old, scope, tabId: tab.id }); entries.splice(0, entries.length, ...next); dirty = true; await flush(entries);
      });
    },
    reconcile(tabs) {
      return transaction(async () => {
        const entries = await state(), live = new Set(tabs.filter(tab => !tab.incognito).map(tab => tab.id));
        const next = entries.filter(entry => live.has(entry.tabId));
        if (next.length !== entries.length) { entries.splice(0, entries.length, ...next); dirty = true; }
        await flush(entries); return entries.map(entry => ({ ...entry }));
      });
    },
  };
}
