import { DEFAULTS, isPageUrl, matchingTab, normalizeUrl, sanitizeSettings } from './core.mjs';
import { createGrouper } from './grouping.mjs';
import { createCatalogue } from './catalogue.mjs';
import { createGroupLibrary } from './group-library.mjs';
import { createWorkspaceVisits, workspaceModel } from './workspaces.mjs';
import { createTabMetadata } from './tab-metadata.mjs';
import { createRecentPages } from './recent-pages.mjs';
import { navigationIntent } from './navigation-model.mjs';
import { createBookmarkManager } from './bookmark-manager.mjs';
import { cleanFavorites, favoriteMutation } from './favorites.mjs';
import { createUndoJournal } from './undo-journal.mjs';

export function createService(baseApi) {
  const journal = createUndoJournal(baseApi), api = journal.api;
  const opening = new Map();
  let writing = Promise.resolve();
  const place = createGrouper(api);
  const catalogue = createCatalogue(api);
  const library = api.readLibrary ? createGroupLibrary(api) : null;
  const visits = createWorkspaceVisits(api);
  const recent = createRecentPages(api);
  const metadata = createTabMetadata(api);
  const bookmarks = createBookmarkManager(api);
  let mutating = Promise.resolve();
  const mutation = work => { const task = mutating.catch(() => {}).then(work); mutating = task.then(() => {}, () => {}); return task; };
  async function ownTab(id, context) {
    const tab = (await api.tabs()).find(tab => tab.id === id && tab.windowId === context.windowId && !tab.incognito);
    if (!tab) throw Error('只能操作当前窗口内的普通标签'); return tab;
  }
  let capturing;
  let batchWriting = Promise.resolve(), libraryGrouping = Promise.resolve();
  async function activate(tab, context, background = false) {
    if (!background) await api.activate(tab.id);
    await catalogue.remember(tab);
    await recent.remember(tab).catch(() => {});
    if (!background && tab.windowId !== context.windowId) await api.focus(tab.windowId);
    if (!background && tab.groupId >= 0 && !(await api.usesNativeLayout?.())) await api.collapseGroup?.(tab.groupId);
  }
  async function libraryPlace(tab, entry) {
    const task = libraryGrouping.catch(() => {}).then(async () => {
      const groups = await api.groups();
      const target = await library.target(entry.id, tab.windowId, groups);
      const groupId = await api.group(tab.id, target?.id);
      if (!target) await api.nameGroup(groupId, entry.title, entry.color);
      await library.bind(groupId, entry.id);
      return groupId;
    });
    libraryGrouping = task; return task;
  }
  async function openPage(page, context, options = {}) {
    if (!page || !isPageUrl(page.url)) throw Error('目录页面已失效或不是HTTP/HTTPS页面。');
    const key = Boolean(context.incognito) + ':' + normalizeUrl(page.url);
    if (opening.has(key)) return opening.get(key);
    const task = (async () => {
      const existing = matchingTab(await api.tabs(), page.url, context);
      if (existing) {
        if (options.workspaceScope) await visits.remember(options.workspaceScope, { ...existing, workspaceTitle: page.title, workspaceUrl: page.url, workspacePeek: options.peek });
        await activate(existing, context, options.background);
        return { reused: true, tabId: existing.id };
      }
      let windowId = context.windowId;
      if (Number.isInteger(options.groupId)) {
        const group = (await api.groups()).find(group => group.id === options.groupId);
        const tabs = await api.tabs();
        if (!group || group.shared || !tabs.some(tab => tab.groupId === group.id &&
          Boolean(tab.incognito) === Boolean(context.incognito))) throw Error('分组已关闭，请重新搜索。');
        windowId = group.windowId;
      }
      const tab = options.reuseSearchTab && windowId === context.windowId ? await api.replaceSearchTab(context.tabId, page.url, context.windowId) : await api.create(page.url, windowId);
      let warning, groupId = tab.groupId;
      try {
        groupId = options.libraryEntry ? await libraryPlace(tab, options.libraryEntry) :
          await place(tab, page, options.folderId, options.groupId) ?? groupId;
      } catch (error) { warning = '页面已打开，分组失败：' + error.message; }
      if (options.workspaceScope) await visits.remember(options.workspaceScope, { ...tab, workspaceTitle: page.title, workspaceUrl: page.url, workspacePeek: options.peek });
      await activate({ ...tab, groupId }, context, options.background);
      return { reused: false, tabId: tab.id, warning };
    })();
    opening.set(key, task);
    try { return await task; } finally { opening.delete(key); }
  }
  return {
    remember: tab => catalogue.remember(tab),
    catalogue: tabs => catalogue.reconcile(tabs),
    captureGroups() {
      if (!library) return Promise.resolve([]);
      if (!capturing) capturing = Promise.all([api.groups(), api.tabs()]).then(([groups, tabs]) =>
        library.capture(groups, tabs)).finally(() => { capturing = undefined; });
      return capturing;
    },
    captureGroup(group) {
      if (!library || group.shared || !group.title || !api.groupTabs) return Promise.resolve();
      return api.groupTabs(group.id).then(tabs => library.capture([group], tabs, { partial: true }));
    },
    async captureTab(tab) {
      if (!library || tab.incognito || !(tab.groupId >= 0) || !api.getGroup) return;
      const group = await api.getGroup(tab.groupId);
      return library.capture([group], [tab], { partial: true });
    },
    forgetGroup: id => library?.unbind(id),
    async activate(id, context) {
      const tab = (await api.tabs()).find(tab => tab.id === id &&
        Boolean(tab.incognito) === Boolean(context.incognito));
      if (!tab) throw new Error('页面已关闭，请重新搜索。');
      await activate(tab, context);
      return { reused: true, tabId: tab.id };
    },
    async visitWorkspace(scope, tabId, context, title, sourceUrl, peek) {
      if (typeof scope !== 'string' || !/^[flg]:.+/.test(scope)) throw Error('无效的工作区');
      const tab = (await api.tabs()).find(tab => tab.id === tabId && tab.windowId === context.windowId && !tab.incognito);
      if (!tab) return false;
      await visits.remember(scope, { ...tab, workspaceTitle: typeof title === 'string' ? title.slice(0, 300) : undefined,
        workspacePeek: typeof peek === 'boolean' ? peek : undefined,
        workspaceUrl: typeof sourceUrl === 'string' && isPageUrl(sourceUrl) ? sourceUrl.slice(0, 8192) : undefined });
      if (isPageUrl(sourceUrl)) await recent.remember({ ...tab, url: sourceUrl }).catch(() => {});
      return true;
    },
    async snapshot(context) {
      const [tree, tabs, preferences, groups] = await Promise.all([
        api.tree(), api.tabs(), api.preferences(), api.groups?.() || [],
      ]);
      if (capturing) await capturing;
      const libraryEntries = !context.incognito && library ? await library.capture(groups, tabs) : [];
      const workspacePages = !context.incognito ? await visits.reconcile(tabs) : [];
      const [libraryLinks, folderGroups, libraryFolders, groupStyles, favorites] = await Promise.all([api.readLibraryLinks?.() || {}, api.bindings?.() || {}, api.readLibraryFolders?.() || {}, api.readGroupStyles?.() || {}, api.readFavorites?.() || {}]);
      let mappingChanged = false;
      for (const [key, groupId] of Object.entries(folderGroups)) {
        const group = groups.find(group => group.id === groupId), libraryId = libraryLinks[String(groupId)];
        if (group && libraryId && key.startsWith(group.windowId + ':')) { const folderId = key.slice(String(group.windowId).length + 1); if (libraryFolders[libraryId] !== folderId) { libraryFolders[libraryId] = folderId; mappingChanged = true; } }
      }
      if (mappingChanged) await baseApi.writeLibraryFolders?.(libraryFolders);
      return {
        ...(!context.incognito ? await metadata.snapshot(tabs).catch(() => ({ tabAliases: {}, tabOrders: {} })) : { tabAliases: {}, tabOrders: {} }),
        recentPages: context.incognito ? [] : await recent.entries().catch(() => []),
        workspacePages, libraryLinks, folderGroups, libraryFolders, groupStyles,
        favorites: context.incognito ? [] : cleanFavorites(favorites),
        favoritesInitialized: Boolean(favorites.initialized),
        undoLabel: context.incognito ? '' : await journal.label(context.windowId),
        treeExpansion: (await api.readTreeExpansion?.() || {})[String(context.windowId)] || {},
        tree, library: libraryEntries, tabs: tabs.filter(tab => Boolean(tab.incognito) === Boolean(context.incognito)),
        groups: groups.filter(group => tabs.some(tab => tab.groupId === group.id &&
          Boolean(tab.incognito) === Boolean(context.incognito))),
        context, settings: sanitizeSettings(DEFAULTS, preferences || {}),
      };
    },
    async configure(patch) {
      const task = writing.catch(() => {}).then(async () => {
        const settings = sanitizeSettings(await api.preferences(), patch);
        await api.savePreferences(settings);
        return settings;
      });
      writing = task;
      return task;
    },
    treeToggle(payload, context) {
      return mutation(async () => {
        if (typeof payload?.expanded !== 'boolean' || typeof payload?.scope !== 'string') throw Error('无效的展开状态');
        const model = workspaceModel(await this.snapshot(context)), entry = model.byScope.get(payload.scope); if (!entry) return false;
        const all = { ...(await api.readTreeExpansion?.() || {}) }, window = { ...(all[String(context.windowId)] || {}) };
        let current = entry;
        while (current) { for (const scope of current.scopes) window[scope] = payload.expanded; current = payload.expanded ? model.entries.find(parent => parent.children.includes(current)) : null; }
        all[String(context.windowId)] = Object.fromEntries(Object.entries(window).slice(-1000));
        await api.writeTreeExpansion?.(Object.fromEntries(Object.entries(all).slice(-20))); return true;
      });
    },
    groupAction(payload, context) {
      return mutation(async () => {
        const snapshot = await this.snapshot(context), model = workspaceModel(snapshot);
        return payload.action === 'copy-links' ? bookmarks.group(payload, snapshot, model) : journal.record('分组整理', context, async () => {
          if (payload?.action === 'recent') { const entry = model.byScope.get(payload.scope); if (!entry) throw Error('目标分组已变化'); for (const scope of entry.scopes) await metadata.reorder(scope, null); return { sorted: true }; }
          return bookmarks.group(payload, snapshot, model);
        });
      });
    },
    bookmarkAction(payload, context) {
      return mutation(async () => { const snapshot = await this.snapshot(context); return journal.record('书签整理', context, () => bookmarks.page(payload, snapshot, workspaceModel(snapshot))); });
    },
    favoriteAction(payload, context) {
      return mutation(async () => { const snapshot = await this.snapshot(context); return payload.action === 'initialize' ? favoriteMutation(api, payload, snapshot) : journal.record('常用入口整理', context, () => favoriteMutation(api, payload, snapshot)); });
    },
    async openFavorite(url, context, options = {}) {
      const item = cleanFavorites(await api.readFavorites?.() || {}).find(item => item.url === normalizeUrl(url));
      if (!item || context.incognito) throw Error('常用入口已变化');
      return openPage(item, context, options);
    },
    undoAction(context) {
      return mutation(async () => { try { return await journal.undo(context); } finally { metadata.reset(); visits.reset(); } });
    },
    bulkAction(payload, context) {
      return mutation(async () => {
        if (!Array.isArray(payload?.tabIds) || !payload.tabIds.length || payload.tabIds.length > 50 || payload.tabIds.some(id => !Number.isInteger(id))) throw Error('每次请选择1至50个当前窗口标签');
        const ids = [...new Set(payload.tabIds)], snapshot = await this.snapshot(context), model = workspaceModel(snapshot);
        const tabs = ids.map(id => snapshot.tabs.find(tab => tab.id === id && tab.windowId === context.windowId && !tab.incognito));
        if (tabs.some(tab => !tab) || context.incognito) throw Error('选中的页面已关闭或不在当前窗口');
        if (payload.action === 'copy-links') return { text: [...new Set(tabs.map(tab => tab.url || tab.pendingUrl).filter(isPageUrl))].join('\n') };
        if (!['move', 'save-folder'].includes(payload.action)) throw Error('无效的批量操作');
        if (tabs.some(tab => snapshot.groups.some(group => group.id === tab.groupId && group.shared))) throw Error('暂不批量整理共享分组');
        let target = model.byScope.get(payload.scope);
        if (payload.action === 'move' && !target?.folderId) throw Error('请选择书签分组');
        // Preflight every source before the first write; duplicate-URL ownership is never guessed.
        const sources = [];
        for (const tab of tabs) sources.push(await bookmarks.resolvePage({ type: 'tab', id: tab.id, scope: model.entries.find(entry => entry.tabs.some(page => page.id === tab.id))?.key }, snapshot, model));
        if (sources.some(source => !isPageUrl(source.url))) throw Error('仅支持HTTP/HTTPS页面');
        if (payload.action === 'move') {
          const groups = snapshot.groups.filter(group => target.groupIds.includes(group.id) && group.windowId === context.windowId);
          if (groups.some(group => group.shared) || groups.length > 1) throw Error('目标存在共享或多个原生组，请先明确归属');
          const folder = await api.bookmarkSubtree(target.folderId);
          if (!folder || folder.url || folder.unmodifiable || folder.parentId === '0') throw Error('目标分组已变化或不可修改');
        }
        return journal.record('批量整理' + tabs.length + '个标签', context, async () => {
          const uniqueSources = [...new Map(sources.map(source => [source.id ? 'b:' + source.id : 'u:' + normalizeUrl(source.url), source])).values()];
          if (payload.action === 'save-folder') {
            const created = await bookmarks.group({ action: 'create-root', title: payload.title }, snapshot, model);
            for (const source of [...new Map(sources.map(source => [normalizeUrl(source.url), source])).values()]) await api.createBookmark({ parentId: created.id, title: source.title || source.url, url: source.url });
          } else {
            for (const sourceEntry of new Set(tabs.map(tab => model.entries.find(entry => entry.tabs.some(page => page.id === tab.id))))) if (sourceEntry) await bookmarks.rememberSource(sourceEntry);
            for (const source of uniqueSources) {
              if (source.id) { if (String(source.parentId) !== target.folderId) await bookmarks.page({ action: 'move', type: 'bookmark', id: String(source.id), parentId: target.folderId }, snapshot, model); }
              else if (!sources.some(other => other.id && normalizeUrl(other.url) === normalizeUrl(source.url))) await api.createBookmark({ parentId: target.folderId, title: source.title || source.url, url: source.url });
            }
            for (const tab of tabs) await this._tabAction({ action: 'move', tabId: tab.id, scope: target.key, syncBookmark: false }, context);
          }
          return { changed: tabs.length };
        });
      });
    },
    tabAction(payload, context) {
      return mutation(() => payload?.action === 'close' ? this._tabAction(payload, context) : journal.record('标签整理', context, () => this._tabAction(payload, context)));
    },
    async _tabAction(payload, context) {
        const tab = await ownTab(payload?.tabId ?? context.tabId, context);
        const action = payload?.action;
        if (action === 'close') { await api.remove(tab.id); await visits.reconcile(await api.tabs()); return { closed: true }; }
        if (action === 'rename') {
          const records = await visits.reconcile(await api.tabs());
          await metadata.rename([tab.url || tab.pendingUrl, ...records.filter(record => record.tabId === tab.id).map(record => record.sourceUrl)], payload.title);
          return { renamed: true };
        }
        if (action === 'pin' || action === 'unpin') {
          await api.pin(tab.id, action === 'pin');
          if (action === 'unpin') {
            const snapshot = await this.snapshot(context), model = workspaceModel(snapshot);
            const entry = model.entries.find(entry => entry.tabs.some(page => page.id === tab.id));
            if (entry?.folderId) {
              const targets = snapshot.groups.filter(group => entry.groupIds.includes(group.id) && group.windowId === context.windowId && !group.shared);
              if (targets.length <= 1) {
                const groupId = await api.group(tab.id, targets[0]?.id);
                if (!targets.length) await api.nameGroup(groupId, entry.title, entry.color);
                await api.saveBindings({ ...(await api.bindings()), [context.windowId + ':' + entry.folderId]: groupId });
              }
            }
          }
          return { pinned: action === 'pin' };
        }
        if (action === 'recent') {
          const entry = workspaceModel(await this.snapshot(context)).byScope.get(payload.scope);
          if (!entry) throw Error('目标分组已变化');
          for (const scope of entry.scopes) await metadata.reorder(scope, null);
          return { sorted: true };
        }
        const snapshot = await this.snapshot(context), model = workspaceModel(snapshot);
        const sourceEntry = model.entries.find(source => source.tabs.some(page => page.id === tab.id));
        if (sourceEntry?.folderId) await bookmarks.rememberSource?.(sourceEntry);
        const entry = model.byScope.get(payload.scope);
        if (action === 'reorder' && payload.scope === 'pinned') {
          const tabs = model.pinned;
          if (!tab.pinned || !tabs.some(item => item.id === payload.beforeId)) throw Error('固定页只能在固定区内排序');
          const target = tabs.find(item => item.id === payload.beforeId);
          await api.move(tab.id, target.index - Number(tab.index < target.index)); return { sorted: true };
        }
        if (!entry) throw Error('目标分组已变化');
        if (action === 'move') {
          if (snapshot.groups.some(group => group.id === tab.groupId && group.shared)) throw Error('暂不移动共享分组页面');
          const groups = snapshot.groups.filter(group => entry.groupIds.includes(group.id) && group.windowId === context.windowId);
          if (groups.some(group => group.shared)) throw Error('暂不修改共享分组');
          if (groups.length > 1) throw Error('存在多个同名目标组，请先明确归属');
          if (payload.syncBookmark && entry.folderId) await bookmarks.page({ action: 'move', type: 'tab', id: tab.id, scope: model.entries.find(source => source.tabs.some(page => page.id === tab.id))?.key || snapshot.workspacePages?.find(record => record.tabId === tab.id)?.scope, parentId: entry.folderId }, snapshot, model);
          if (tab.pinned) await api.pin(tab.id, false);
          let groupId;
          if (entry.folderId) {
            const bindings = await api.bindings(), key = context.windowId + ':' + entry.folderId;
            groupId = await api.group(tab.id, groups[0]?.id);
            if (!groups.length) await api.nameGroup(groupId, entry.title, entry.color);
            await api.saveBindings({ ...bindings, [key]: groupId });
          } else if (entry.key.startsWith('l:')) groupId = await libraryPlace(tab, await library.get(entry.key.slice(2)));
          else if (groups[0]) groupId = await api.group(tab.id, groups[0].id);
          else throw Error('目标分组已关闭');
          await visits.transfer(entry.key, tab);
          if (!Number.isInteger(payload.beforeId)) return { moved: true, groupId };
        } else if (action !== 'reorder') throw Error('无效的标签操作');
        if (snapshot.groups.some(group => group.id === tab.groupId && group.shared)) throw Error('暂不排序共享分组页面');
        const updated = workspaceModel(await this.snapshot(context)).byScope.get(entry.key);
        const ids = (updated?.tabs || []).map(item => item.id).filter(id => id !== tab.id);
        const before = ids.indexOf(payload.beforeId);
        if (before < 0) ids.push(tab.id); else ids.splice(before, 0, tab.id);
        if (!updated?.tabs.some(item => item.id === tab.id)) throw Error('标签不属于此分组');
        const target = (await api.tabs()).find(item => item.id === payload.beforeId);
        if (target) {
          if (target.windowId !== context.windowId || !updated.tabs.some(item => item.id === target.id)) throw Error('排序目标不属于此分组');
          const current = await ownTab(tab.id, context);
          await api.move(tab.id, target.index - Number(current.index < target.index));
        }
        await metadata.reorder(entry.key, ids);
        return { sorted: true };
    },
    async navigate(text, context, options = {}) {
      const intent = navigationIntent(text);
      if (!intent || intent.type === 'blocked') throw Error('只支持HTTP/HTTPS网址或普通搜索词。');
      if (intent.type === 'url') return openPage({ url: intent.url }, context, options);
      if (options.reuseSearchTab) await api.searchSearchTab(context.tabId, intent.text, context.windowId);
      else await api.searchNewTab(intent.text, context.windowId);
      return { searched: true };
    },
    async openRecent(url, context, options = {}) {
      if (!(await recent.entries()).some(record => record.url === normalizeUrl(url))) throw Error('最近记录不存在');
      return openPage({ url }, context, options);
    },
    async open(id, context, options = {}) {
      const bookmark = await api.bookmark(String(id));
      if (!bookmark || !isPageUrl(bookmark.url)) throw Error('这条收藏不是 HTTP/HTTPS 页面，暂不支持打开。');
      return openPage(bookmark, context, options);
    },
    async openLibrary(libraryId, pageId, context, options = {}) {
      if (context.incognito) throw Error('隐身模式不读取本机分组目录。');
      const entry = await library?.get(libraryId), page = entry?.pages.find(page => page.id === pageId);
      if (!entry || !page) throw Error('目录页面已变化，请重新搜索。');
      return openPage(page, context, { ...options, libraryEntry: entry });
    },
    async openMany(items, context) {
      if (!Array.isArray(items) || !items.length || items.length > 20) throw Error('每次请选择1至20项。');
      for (const item of items) {
        if (!item || !['tab', 'bookmark', 'library'].includes(item.type) ||
          (item.type === 'tab' ? !Number.isInteger(item.id) : typeof item.id !== 'string')) throw Error('无效的选择。');
      }
      const selected = [...new Map(items.map(item => [item.type + ':' + item.id + ':' + (item.libraryId || ''), item])).values()];
      const task = batchWriting.catch(() => {}).then(async () => {
        const results = [], errors = [];
        for (const item of selected) {
          try {
            let result;
            if (item.type === 'tab') {
              const tab = (await api.tabs()).find(tab => tab.id === item.id && Boolean(tab.incognito) === Boolean(context.incognito));
              if (!tab) throw Error('页面已关闭。');
              await activate(tab, context, true); result = { reused: true, tabId: tab.id };
            } else if (item.type === 'library') result = await this.openLibrary(item.libraryId, item.id, context, { background: true });
            else result = await this.open(item.id, context, { folderId: item.folderId, groupId: item.groupId, background: true });
            results.push(result);
          } catch (error) { errors.push({ id: item.id, error: error.message }); }
        }
        if (results.length) {
          const first = (await api.tabs()).find(tab => tab.id === results[0].tabId);
          if (first) await activate(first, context);
        }
        return { requested: selected.length, opened: results.filter(result => !result.reused).length,
          reused: results.filter(result => result.reused).length, results, errors };
      });
      batchWriting = task; return task;
    },
  };
}
