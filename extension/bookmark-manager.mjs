import { buildIndex, isPageUrl, normalizeUrl } from './core.mjs';
export const GROUP_ICONS = ['folder', 'code', 'terminal', 'database', 'cloud', 'book', 'star', 'tools'];
export const GROUP_COLORS = ['purple', 'blue', 'green', 'red', 'orange', 'grey'];
const titleFor = value => { const title = String(value || '').trim(); if (!title || title.length > 120) throw Error('名称须为1至120个字'); return title; };
const userNode = node => { if (!node || node.unmodifiable || node.folderType || !node.parentId || node.parentId === '0') throw Error('不能修改浏览器系统根目录或受管理的书签'); return node; };
const collect = node => node ? [node, ...(node.children || []).flatMap(collect)] : [];

export function createBookmarkManager(api) {
  const node = async id => { const value = await api.bookmarkSubtree(String(id)); if (!value) throw Error('书签已变化，请重新打开菜单'); return value; };
  const folder = async (id, editable = false) => { const value = await node(id); if (value.url) throw Error('目标不是书签目录'); if (editable) userNode(value); if (value.unmodifiable || String(value.id) === '0') throw Error('目标为受管理或不可写的根目录'); return value; };
  const rootId = async () => { const index = buildIndex(await api.tree(), true); return [...index.nodes.values()].find(n => n.folderType === 'bookmarks-bar')?.id || [...index.nodes.values()].find(n => n.id === '1')?.id; };
  const validDestination = async (source, parentId) => { const parent = await folder(parentId); if (source && collect(source).some(n => String(n.id) === String(parent.id))) throw Error('不能把目录移进自身或子目录'); return parent; };
  async function copy(source, parentId, title, index) {
    if (collect(source).length > 2000) throw Error('单次最多复制2000个书签节点');
    const created = await api.createBookmark({ parentId: String(parentId), title, ...(source.url ? { url: source.url } : {}), ...(Number.isInteger(index) ? { index } : {}) });
    for (const child of source.children || []) await copy(child, created.id, child.title || '', undefined);
    return created;
  }
  async function rememberSource(entry) {
    if (!entry?.folderId) return;
    const links = { ...(await api.readLibraryFolders?.() || {}) };
    for (const scope of entry.scopes) if (scope.startsWith('l:')) links[scope.slice(2)] = entry.folderId;
    await api.writeLibraryFolders?.(links);
  }
  return {
    rememberSource,
    async group(payload, snapshot, model) {
      if (snapshot.context.incognito) throw Error('隐身窗口不能修改书签分组');
      if (!payload || typeof payload !== 'object') throw Error('无效的分组操作');
      const entry = model.byScope.get(payload.scope);
      if (payload.action === 'create-root') {
        const parentId = await rootId(); if (!parentId) throw Error('未找到书签栏'); const created = await api.createBookmark({ parentId, title: titleFor(payload.title) });
        const styles = { ...(await api.readGroupStyles?.() || {}) }; styles['f:' + created.id] = { independent: true }; await api.writeGroupStyles?.(styles); return created;
      }
      if (!entry) throw Error('分组已变化，请重新打开菜单');
      if (payload.action === 'copy-links') {
        const urls = new Set();
        if (entry.folderId) for (const n of collect(await folder(entry.folderId))) if (isPageUrl(n.url)) urls.add(normalizeUrl(n.url));
        for (const scope of entry.scopes) if (scope.startsWith('l:')) for (const p of snapshot.library.find(l => l.id === scope.slice(2))?.pages || []) if (isPageUrl(p.url)) urls.add(normalizeUrl(p.url));
        return { text: [...urls].join('\n') };
      }
      if (payload.action === 'icon') {
        if (!GROUP_ICONS.includes(payload.icon) || !GROUP_COLORS.includes(payload.color)) throw Error('无效的图标或颜色');
        const styles = { ...(await api.readGroupStyles?.() || {}) }; styles[entry.key] = { ...styles[entry.key], icon: payload.icon, color: payload.color };
        await api.writeGroupStyles?.(Object.fromEntries(Object.entries(styles).slice(-500))); return { styled: true };
      }
      if (payload.action === 'save-folder') {
        if (entry.folderId) return { id: entry.folderId };
        const parentId = await rootId(), created = await api.createBookmark({ parentId, title: titleFor(entry.title) });
        const urls = new Map();
        for (const scope of entry.scopes) if (scope.startsWith('l:')) for (const page of snapshot.library.find(lib => lib.id === scope.slice(2))?.pages || []) if (isPageUrl(page.url)) urls.set(normalizeUrl(page.url), page.title);
        for (const tab of snapshot.tabs.filter(tab => entry.groupIds.includes(tab.groupId) && !tab.incognito)) if (isPageUrl(tab.url)) urls.set(normalizeUrl(tab.url), tab.title);
        for (const [url, title] of urls) await api.createBookmark({ parentId: created.id, url, title: title || url });
        const mapped = { ...entry, folderId: created.id }; await rememberSource(mapped);
        const bindings = { ...(await api.bindings?.() || {}) };
        for (const id of entry.groupIds) { const g = snapshot.groups.find(g => g.id === id); if (g && !g.shared) bindings[g.windowId + ':' + created.id] = id; }
        await api.saveBindings?.(bindings); return created;
      }
      if (!entry.folderId) throw Error('这是未保存的分组记录，请先保存为书签分组');
      const source = await folder(entry.folderId, true); await rememberSource(entry);
      if (payload.action === 'rename') {
        const title = titleFor(payload.title); await api.updateBookmark(source.id, { title });
        const bindings = { ...(await api.bindings?.() || {}) };
        for (const id of entry.groupIds) { const g = snapshot.groups.find(g => g.id === id); if (g && !g.shared && g.windowId === snapshot.context.windowId) { await api.updateGroup(id, { title }); bindings[g.windowId + ':' + source.id] = id; } }
        await api.saveBindings?.(bindings); return { renamed: true };
      }
      if (payload.action === 'create-child') {
        const created = await api.createBookmark({ parentId: source.id, title: titleFor(payload.title) });
        const styles = { ...(await api.readGroupStyles?.() || {}) }; styles['f:' + created.id] = { independent: true }; await api.writeGroupStyles?.(styles); return created;
      }
      if (payload.action === 'duplicate') {
        const created = await copy(source, source.parentId, titleFor(payload.title || source.title + ' · 副本'), source.index + 1);
        const styles = { ...(await api.readGroupStyles?.() || {}) };
        const copiedTree = await api.bookmarkSubtree(created.id);
        for (const node of collect(copiedTree)) if (!node.url) styles['f:' + node.id] = { independent: true };
        await api.writeGroupStyles?.(styles); return created;
      }
      if (payload.action === 'move' || payload.action === 'reorder') {
        let parentId = payload.parentId, index;
        if (payload.beforeId) { const before = await folder(payload.beforeId, true); parentId = before.parentId; index = before.index - Number(source.parentId === parentId && source.index < before.index); }
        await validDestination(source, parentId);
        const styles = { ...(await api.readGroupStyles?.() || {}) };
        for (const node of collect(source)) if (!node.url) styles['f:' + node.id] = { ...styles['f:' + node.id], independent: true };
        await api.writeGroupStyles?.(styles);
        return api.moveBookmark(source.id, { parentId: String(parentId), ...(Number.isInteger(index) ? { index } : {}) });
      }
      if (payload.action === 'delete') { await api.removeBookmarkTree(source.id); return { deleted: true, closedTabs: 0 }; }
      throw Error('不支持的分组操作');
    },
    async resolvePage(payload, snapshot, model) {
      if (!payload || typeof payload !== 'object') throw Error('无效的书签操作');
      if (snapshot.context.incognito) throw Error('隐身窗口不能修改书签');
      const entry = model.byScope.get(payload.scope), index = buildIndex(snapshot.tree, true);
      const globallyManaged = new Set(Object.values(snapshot.libraryFolders || {}));
      if (payload.type === 'bookmark') { const bookmark = userNode(await node(payload.id)); if (!bookmark.url) throw Error('目标不是页面书签'); return bookmark; }
      const tab = snapshot.tabs.find(tab => tab.id === payload.id && tab.windowId === snapshot.context.windowId && !tab.incognito);
      if (!tab) throw Error('页面已关闭或不在当前窗口');
      const visit = snapshot.workspacePages?.find(record => record.tabId === tab.id && entry?.scopes.includes(record.scope) && record.sourceUrl);
      const url = normalizeUrl(visit?.sourceUrl || tab.url || tab.pendingUrl);
      const candidateNodes = entry?.folderId ? collect(index.nodes.get(entry.folderId)) : index.bookmarks;
      let candidates = candidateNodes.filter(n => n.url && normalizeUrl(n.url) === url);
      if (candidates.length > 1 && !entry?.folderId) {
        const managed = candidates.filter(n => { let parent = index.nodes.get(n.parentId); while (parent) { if (globallyManaged.has(String(parent.id))) return true; parent = index.nodes.get(parent.parentId); } return false; });
        if (managed.length === 1) candidates = managed;
      }
      if (candidates.length > 1) throw Error('同一网址有多个书签，请在分组搜索中选择具体书签');
      return candidates[0] || { url, title: tab.title || url, unsaved: true };
    },
    async page(payload, snapshot, model) {
      const source = await this.resolvePage(payload, snapshot, model);
      if (['rename', 'move', 'delete'].includes(payload.action)) await rememberSource(model.byScope.get(payload.scope));
      if (payload.action === 'copy-link') return { text: source.url };
      if (payload.action === 'move' || payload.action === 'save') {
        const parent = await folder(payload.parentId); if (!isPageUrl(source.url)) throw Error('只保存HTTP/HTTPS页面');
        if (source.unsaved || payload.action === 'save') return api.createBookmark({ parentId: parent.id, title: source.title, url: source.url });
        userNode(source); return api.moveBookmark(source.id, { parentId: parent.id });
      }
      if (source.unsaved) throw Error('页面还没有书签，先保存到分组'); userNode(source);
      if (payload.action === 'rename') return api.updateBookmark(source.id, { title: titleFor(payload.title) });
      if (payload.action === 'duplicate') return copy(source, source.parentId, source.title + ' · 副本', source.index + 1);
      if (payload.action === 'delete') { await api.removeBookmark(source.id); return { deleted: true, closedTabs: 0 }; }
      throw Error('不支持的书签操作');
    },
  };
}
