import styles from './workspace.css';
import { workspaceModel, searchWorkspace } from './workspaces.mjs';
import { normalizeUrl } from './core.mjs';
import { favoriteDisplayModel } from './favorites.mjs';
import { formatRecentAge } from './recent-pages.mjs';
import { managementIcon } from './management-view.mjs';
const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
const glyph = (cls, kind) => {
  const node = el('span', cls);
  node.innerHTML = kind === 'folder' ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h18"/></svg>' : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></svg>';
  node.setAttribute('aria-hidden', 'true'); return node;
};

export class WorkspaceSidebar {
  constructor(root, bridge, { onClose = () => {}, onTabMenu = () => {}, onGroupMenu = () => {}, onBookmarkMenu = () => {} } = {}) {
    this.root = root; this.bridge = bridge; this.onClose = onClose; this.onTabMenu = onTabMenu; this.onGroupMenu = onGroupMenu; this.onBookmarkMenu = onBookmarkMenu; this.collapsed = new Set();
    this.selected = new Map(); this.multi = false; this.request = 0; this.suspended = false;
    this.tabSelection = new Set(); this.selectionAnchor = null;
    root.addEventListener('keydown', event => {
      if (event.isComposing || ['INPUT', 'TEXTAREA'].includes(event.target.tagName)) return;
      if (event.key === 'Escape' && this.tabSelection.size) { event.preventDefault(); this.clearTabSelection(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); this.undo(); }
    });
    const sheet = new CSSStyleSheet(); sheet.replaceSync(styles);
    const owner = root.getRootNode(); owner.adoptedStyleSheets = [...owner.adoptedStyleSheets, sheet]; root.className = 'ws';
    const header = el('header', 'ws-header'); header.append(el('strong', '', '轻工作区'));
    const close = el('button', 'ws-icon-button', '×'); close.setAttribute('aria-label', '关闭工作区面板'); close.onclick = onClose; header.append(close);
    this.tree = el('div', 'ws-tree');
    this.favorites = el('div', 'ws-favorites'); this.favorites.setAttribute('aria-label', '常用入口');
    this.favoriteSection = el('section', 'ws-saved-favorites'); this.favoritesOpen = false;
    this.selectionBar = el('div', 'ws-selection-bar'); this.selectionBar.hidden = true;
    this.selectionCount = el('span', 'ws-selection-count');
    const manage = el('button', 'ws-button', '管理所选'); manage.onclick = event => { const tab = this.snapshot?.tabs.find(tab => this.tabSelection.has(tab.id)); if (tab) this.onTabMenu(tab, this.model.entries.find(entry => entry.tabs.some(page => page.id === tab.id)), false, { x: event.clientX, y: event.clientY }); };
    const clear = el('button', 'ws-button', '取消'); clear.onclick = () => this.clearTabSelection(); this.selectionBar.append(this.selectionCount, manage, clear);
    this.undoBar = el('div', 'ws-undo-bar'); this.undoBar.hidden = true;
    this.undoText = el('span'); const undo = el('button', 'ws-button', '撤销'); undo.setAttribute('aria-label', '撤销上次侧栏操作'); undo.onclick = () => this.undo(); this.undoBar.append(this.undoText, undo);
    this.tree.onscroll = () => { if (this.scope && this.root.classList.contains('ws-drawn')) this.positionSearch(); };
    this.status = el('div', 'ws-status'); this.status.setAttribute('role', 'status');
    this.hint = el('footer', 'ws-hint', '分组只显示选开页 · 悬停组名搜索完整目录');
    this.popup = el('section', 'ws-hover'); this.popup.hidden = true; this.popup.setAttribute('aria-label', '分组搜索浮窗');
    this.popup.onmouseenter = () => { clearTimeout(this.hideTimer); clearTimeout(this.popupExitTimer); this.popupExitTimer = null; this.popup.classList.remove('is-closing'); };
    this.popup.onmouseleave = () => this.scheduleHide();
    const head = el('div', 'ws-hover-head'); head.append(glyph('ws-search-icon', 'search')); this.input = el('input', 'ws-search'); this.input.type = 'search';
    this.input.setAttribute('aria-label', '搜索此分组'); this.input.autocomplete = 'off';
    const dismiss = el('button', 'ws-icon-button', '×'); dismiss.setAttribute('aria-label', '收起悬停搜索'); dismiss.onclick = () => this.hideSearch(true);
    head.append(this.input, dismiss); this.actions = el('div', 'ws-actions');
    this.toggle = el('button', 'ws-button', '多选'); this.toggle.onclick = () => { this.multi = !this.multi; this.selected.clear(); this.renderSearch(); };
    this.openSelected = el('button', 'ws-button'); this.openSelected.onclick = () => this.openMany();
    this.actions.append(this.toggle, this.openSelected);
    this.results = el('div', 'ws-results'); this.searchHint = el('div', 'ws-search-hint');
    this.popup.append(head, this.actions, this.results, this.searchHint); root.replaceChildren(header, this.selectionBar, this.tree, this.undoBar, this.status, this.hint, this.popup);
    this.input.oninput = () => { clearTimeout(this.inputTimer); this.inputTimer = setTimeout(() => this.renderSearch(), 60); };
    this.popup.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.hideSearch(true); }
      if (event.key === 'Enter' && event.target === this.input) { event.preventDefault(); this.resultButtons?.[0]?.click(); }
      if (event.key === 'ArrowDown' && event.target === this.input) { event.preventDefault(); this.resultButtons?.[0]?.focus(); }
    };
  }
  async show() { this.suspended = false; await this.refresh(); if (!this.suspended && !this.unsubscribe) this.unsubscribe = this.bridge.subscribe(() => this.refresh()); }
  refresh() {
    if (this.suspended) return Promise.resolve();
    if (this.dragging) { this.refreshAfterDrag = true; return Promise.resolve(); }
    if (this.refreshing) { this.refreshAgain = true; return this.refreshing; }
    const request = ++this.request;
    this.refreshing = this.bridge.snapshot().then(snapshot => {
      if (this.suspended || request !== this.request) return;
      if (this.dragging) { this.refreshAfterDrag = true; return; }
      this.snapshot = snapshot; this.model = workspaceModel(snapshot);
      // Keep the active page's source alias only. Native group membership is
      // projected directly from live tabs; no mass workspace-record import.
      const current = this.model.entries.find(entry => entry.tabs.some(tab => tab.id === snapshot.context.tabId));
      if (current && !snapshot.workspacePages?.some(record => record.tabId === snapshot.context.tabId && current.scopes.includes(record.scope)))
        this.bridge.visitWorkspace(current.key, snapshot.context.tabId).catch(error => { if (!this.suspended) this.status.textContent = error.message; });
      if (!this.treeInitialized) {
        const hasWork = entry => entry.tabs.length || entry.children.some(hasWork);
        for (const entry of this.model.entries) if (entry.children.length && !hasWork(entry)) this.collapsed.add(entry.key);
        this.treeInitialized = true;
      }
      for (const entry of this.model.entries) {
        const persisted = entry.scopes.map(scope => snapshot.treeExpansion?.[scope]).find(value => typeof value === 'boolean');
        if (persisted === true) this.collapsed.delete(entry.key); else if (persisted === false) this.collapsed.add(entry.key);
      }
      const peek = snapshot.workspacePages?.some(record => record.tabId === snapshot.context.tabId && record.peek);
      if (this.lastActiveTab !== snapshot.context.tabId && !peek) {
        this.lastActiveTab = snapshot.context.tabId;
        const active = this.model.entries.find(entry => entry.tabs.some(tab => tab.id === snapshot.context.tabId));
        let entry = active;
        while (entry) {
          this.collapsed.delete(entry.key); snapshot.treeExpansion ||= {}; for (const scope of entry.scopes) snapshot.treeExpansion[scope] = true;
          entry = this.model.entries.find(parent => parent.children.includes(entry));
        }
        if (active) this.bridge.treeToggle?.(active.key, true).catch(error => { this.status.textContent = error.message; });
      }
      this.renderFavorites(); this.updateTabSelection();
      this.undoBar.hidden = !snapshot.undoLabel; this.undoText.textContent = snapshot.undoLabel || '';
      this.renderTree();
      if (this.scope) { this.entry = this.model.byScope.get(this.scope); if (this.entry) this.renderSearch(); else this.hideSearch(); }
    }).catch(error => { if (!this.suspended) this.status.textContent = error.message; }).finally(() => {
      this.refreshing = null; if (this.refreshAgain && !this.suspended) { this.refreshAgain = false; this.refresh(); }
    });
    return this.refreshing;
  }
  dispose() {
    this.suspended = true; ++this.request; this.unsubscribe?.(); this.unsubscribe = null;
    clearTimeout(this.hoverTimer); clearTimeout(this.hideTimer); clearTimeout(this.inputTimer); clearTimeout(this.activationTimer);
    this.hideSearch(); this.snapshot = null; this.model = null; this.tree.replaceChildren(); this.favorites.replaceChildren(); this.favoriteSection.replaceChildren(); this.selected.clear(); this.clearTabSelection(); this.undoBar.hidden = true;
  }
  renderFavorites() {
    this.favorites.replaceChildren(); this.favoriteSection.replaceChildren();
    const items = favoriteDisplayModel(this.snapshot);
    if (!items.length) return;
    const head = el('div', 'ws-group-head'), toggle = el('button', 'ws-folder'); toggle.type = 'button';
    toggle.setAttribute('aria-label', '常用入口'); toggle.setAttribute('aria-expanded', String(this.favoritesOpen));
    const icon = el('span', 'ws-folder-icon'); icon.innerHTML = managementIcon('star'); icon.setAttribute('aria-hidden', 'true');
    toggle.append(icon, el('span', 'ws-folder-name', '常用入口 · ' + items.length));
    toggle.onclick = () => { this.favoritesOpen = !this.favoritesOpen; this.renderFavorites(); };
    head.append(toggle); this.favoriteSection.append(head, this.favorites); this.favorites.hidden = !this.favoritesOpen;
    // Closed sections keep saved URLs, not hidden rows/listeners/favicon loads.
    if (!this.favoritesOpen) return;
    for (const item of items) {
      const button = el('button', 'ws-favorite ws-tab'); button.type = 'button'; button.title = item.title; button.setAttribute('aria-label', '常用入口 ' + item.title); button.dataset.url = item.url;
      const tab = this.snapshot.tabs.find(tab => normalizeUrl(tab.url || tab.pendingUrl) === normalizeUrl(item.url) && tab.windowId === this.snapshot.context.windowId);
      button.classList.toggle('is-active', tab?.id === this.snapshot.context.tabId); button.append(this.icon(item.url, item.title), el('span', 'ws-tab-title', item.title));
      button.onclick = () => this.bridge.openFavorite(item.url).catch(error => { this.status.textContent = error.message; });
      button.oncontextmenu = event => { event.preventDefault(); this.onFavoriteMenu?.(item, { x: event.clientX, y: event.clientY }); };
      button.draggable = true;
      button.ondragstart = event => { event.dataTransfer.setData('text/x-light-favorite', item.url); this.dragging = 'favorite:' + item.url; };
      button.ondragend = () => { this.dragging = null; if (this.refreshAfterDrag) { this.refreshAfterDrag = false; this.refresh(); } };
      button.ondragover = event => event.preventDefault();
      button.ondrop = async event => { event.preventDefault(); const url = event.dataTransfer.getData('text/x-light-favorite'); if (url && url !== item.url) { await this.bridge.favoriteAction({ action: 'reorder', url, beforeUrl: item.url }); this.dragging = null; await this.refresh(); } };
      this.favorites.append(button);
    }
    this.favorites.hidden = !this.favorites.childNodes.length;
  }
  selectTab(id, event) {
    const ids = [...this.tree.querySelectorAll('.ws-tab-row')].map(row => Number(row.dataset.tabId));
    if (event.shiftKey && this.selectionAnchor !== null && ids.includes(this.selectionAnchor)) {
      const a = ids.indexOf(this.selectionAnchor), b = ids.indexOf(id);
      for (const selected of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) if (this.tabSelection.size < 50) this.tabSelection.add(selected);
    } else { if (this.tabSelection.has(id)) this.tabSelection.delete(id); else if (this.tabSelection.size < 50) this.tabSelection.add(id); this.selectionAnchor = id; }
    this.updateTabSelection();
  }
  updateTabSelection() {
    const live = new Set((this.snapshot?.tabs || []).map(tab => tab.id));
    for (const id of this.tabSelection) if (!live.has(id)) this.tabSelection.delete(id);
    this.selectionBar.hidden = !this.tabSelection.size; this.selectionCount.textContent = '已选 ' + this.tabSelection.size;
    for (const row of this.tree.querySelectorAll('.ws-tab-row')) { const selected = this.tabSelection.has(Number(row.dataset.tabId)); row.classList.toggle('is-selected', selected); row.querySelector('.ws-tab')?.setAttribute('aria-pressed', String(selected)); }
  }
  clearTabSelection() { this.tabSelection.clear(); this.selectionAnchor = null; this.updateTabSelection(); }
  async undo() {
    if (this.undoing || !this.bridge.undoAction) return; this.undoing = true;
    try { const result = await this.bridge.undoAction(); this.clearTabSelection(); await this.refresh(); this.status.textContent = '已撤销：' + result.label; }
    catch (error) { this.status.textContent = error.message; }
    finally { this.undoing = false; }
  }
  icon(url, title) {
    const icon = el('span', 'ws-favicon', title?.slice(0, 1) || '•'); const src = this.bridge.iconUrl?.(url);
    if (src) { const img = el('img'); img.src = src; img.alt = ''; img.loading = 'lazy'; img.onerror = () => { icon.textContent = title?.slice(0, 1) || '•'; }; icon.replaceChildren(img); }
    return icon;
  }
  tabRow(tab, entry) {
    const row = el('div', 'ws-tab-row'); row.dataset.tabId = tab.id;
    const button = el('button', 'ws-tab'); button.type = 'button'; button.dataset.tabId = tab.id;
    if (tab.id === this.snapshot.context.tabId) row.classList.add('is-active');
    button.setAttribute('aria-label', '切换工作页 ' + (tab.displayTitle || tab.title));
    button.append(this.icon(tab.url || tab.pendingUrl, tab.displayTitle || tab.title), el('span', 'ws-tab-title', tab.displayTitle || tab.title || tab.url));
    button.onclick = async event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) { clearTimeout(this.activationTimer); this.selectTab(tab.id, event); return; }
      if (this.tabSelection.size) this.clearTabSelection();
      clearTimeout(this.activationTimer); this.activationTimer = setTimeout(async () => {
        try { await this.bridge.activate(tab.id); if (entry) await this.bridge.visitWorkspace(entry.key, tab.id); await this.refresh(); }
        catch (error) { this.status.textContent = error.message; }
      }, 180);
    };
    const rename = event => { clearTimeout(this.activationTimer); this.onTabMenu(tab, entry, true, { x: event.clientX, y: event.clientY }); };
    button.ondblclick = rename;
    row.oncontextmenu = event => { event.preventDefault(); if (this.tabSelection.size && !this.tabSelection.has(tab.id)) this.clearTabSelection(); this.onTabMenu(tab, entry, false, { x: event.clientX, y: event.clientY }); };
    const close = el('button', 'ws-tab-close', '×'); close.type = 'button'; close.setAttribute('aria-label', '关闭页面 ' + (tab.displayTitle || tab.title));
    close.onclick = async () => { try { await this.runTabAction({ action: 'close', tabId: tab.id }); await this.refresh(); } catch (error) { this.status.textContent = error.message; } };
    row.append(button, close); row.draggable = Boolean(this.bridge.tabAction);
    row.classList.toggle('is-selected', this.tabSelection.has(tab.id)); button.setAttribute('aria-pressed', String(this.tabSelection.has(tab.id)));
    row.ondragstart = event => {
      if (this.tabSelection.size > 1) { event.preventDefault(); this.status.textContent = '多选标签请用管理所选移动'; return; }
      this.hideSearch(); this.dragging = tab.id;
      event.dataTransfer.setData('text/x-light-tab', String(tab.id)); event.dataTransfer.effectAllowed = 'move'; row.classList.add('is-dragging');
    };
    row.ondragend = () => { this.dragging = null; this.operating = false; row.classList.remove('is-dragging'); this.clearDrop(); if (this.refreshAfterDrag) { this.refreshAfterDrag = false; this.refresh(); } };
    row.ondragover = event => { if (!this.dragging || this.dragging === tab.id) return; event.preventDefault(); event.stopPropagation(); row.classList.add('is-drop-before'); };
    row.ondragleave = () => row.classList.remove('is-drop-before');
    row.ondrop = async event => {
      event.preventDefault(); event.stopPropagation(); this.clearDrop();
      const id = Number(event.dataTransfer.getData('text/x-light-tab')); if (!Number.isInteger(id) || id === tab.id) return;
      const source = this.model.entries.find(entry => entry.tabs.some(tab => tab.id === id));
      const scope = tab.pinned ? 'pinned' : entry?.key;
      try { await this.runTabAction({ action: scope === 'pinned' || source?.key === scope ? 'reorder' : 'move', tabId: id, scope, beforeId: tab.id, syncBookmark: true }); await this.refresh(); }
      catch (error) { this.status.textContent = error.message; }
    };
    return row;
  }
  async runTabAction(payload) {
    if (this.operating) return;
    this.operating = true;
    try { return await this.bridge.tabAction(payload); }
    finally { this.operating = false; }
  }
  clearDrop() { for (const node of this.tree.querySelectorAll('.is-drop-before,.is-drop-target')) node.classList.remove('is-drop-before', 'is-drop-target'); }
  renderTree() {
    const scroll = this.tree.scrollTop; this.tree.replaceChildren();
    const pinned = el('div', 'ws-pinned'); pinned.setAttribute('aria-label', '固定标签');
    for (const tab of this.model.pinned) { const row = this.tabRow(tab); row.classList.add('ws-pin'); pinned.append(row); }
    if (pinned.childNodes.length) this.tree.append(pinned);
    if (this.favoriteSection.childNodes.length) this.tree.append(this.favoriteSection);
    const counts = new Map();
    const countOpen = entry => {
      if (!counts.has(entry)) counts.set(entry, entry.tabs.length + entry.children.reduce((total, child) => total + countOpen(child), 0));
      return counts.get(entry);
    };
    const draw = (entry, depth = 0) => {
      const section = el('section', 'ws-group'); section.dataset.scope = entry.key; section.style.setProperty('--depth', depth);
      const head = el('div', 'ws-group-head'); const button = el('button', 'ws-folder'); button.type = 'button'; button.dataset.scope = entry.key;
      button.setAttribute('aria-label', '分组 ' + entry.title); button.setAttribute('aria-expanded', String(!this.collapsed.has(entry.key)));
      const open = !this.collapsed.has(entry.key); section.dataset.expanded = String(open);
      const folder = glyph('ws-folder-icon', 'folder'); folder.innerHTML = managementIcon(!entry.style?.icon || entry.style.icon === 'folder' ? open ? 'folder-open' : 'folder' : entry.style.icon); folder.dataset.color = entry.color || 'purple';
      button.append(folder, el('span', 'ws-folder-name', entry.title));
      const count = countOpen(entry);
      section.dataset.openCount = String(count);
      if (count) { const badge = el('span', 'ws-group-count', String(count)); badge.setAttribute('aria-hidden', 'true'); button.append(badge); button.title = entry.title + ' · 已打开 ' + count + ' 页'; }
      button.onclick = () => {
        this.hideSearch(); const expanded = this.collapsed.has(entry.key);
        if (expanded) this.collapsed.delete(entry.key); else this.collapsed.add(entry.key);
        this.snapshot.treeExpansion ||= {}; for (const scope of entry.scopes) this.snapshot.treeExpansion[scope] = expanded;
        this.bridge.treeToggle?.(entry.key, expanded).catch(error => { this.status.textContent = error.message; });
        this.renderTree();
      };
      head.append(button);
      const search = el('button', 'ws-group-search'); search.append(glyph('', 'search')); search.type = 'button'; search.setAttribute('aria-label', '搜索分组 ' + entry.title);
      search.onclick = () => this.showSearch(entry, head, true); head.append(search);
      head.onmouseenter = () => { if (this.dragging) return; clearTimeout(this.hideTimer); clearTimeout(this.hoverTimer); this.hoverTimer = setTimeout(() => this.showSearch(entry, head), 260); };
      head.ondragover = event => { if (this.dragging) { event.preventDefault(); head.classList.toggle('is-drop-before', String(this.dragging).startsWith('folder:') && !event.shiftKey); head.classList.toggle('is-drop-target', !String(this.dragging).startsWith('folder:') || event.shiftKey); } };
      head.ondragleave = () => head.classList.remove('is-drop-target', 'is-drop-before');
      head.ondrop = async event => {
        event.preventDefault(); this.clearDrop();
        try {
          const source = event.dataTransfer.getData('text/x-light-folder');
          if (source) {
            if (!entry.folderId) throw Error('目标分组需要先保存为书签目录');
            await this.bridge.groupAction({ action: event.shiftKey ? 'move' : 'reorder', scope: 'f:' + source, ...(event.shiftKey ? { parentId: entry.folderId } : { beforeId: entry.folderId }) });
          } else {
            const id = Number(event.dataTransfer.getData('text/x-light-tab')); if (!Number.isInteger(id)) return;
            await this.runTabAction({ action: 'move', tabId: id, scope: entry.key, syncBookmark: true }); this.collapsed.delete(entry.key);
          }
          await this.refresh();
        } catch (error) { this.status.textContent = error.message; }
      };
      head.draggable = Boolean(entry.folderId && this.bridge.groupAction); if (head.draggable) head.classList.add('is-folder-drag');
      head.ondragstart = event => { if (event.target !== head && !head.contains(event.target)) return; this.hideSearch(); this.dragging = 'folder:' + entry.folderId; event.dataTransfer.setData('text/x-light-folder', entry.folderId); event.dataTransfer.effectAllowed = 'move'; head.classList.add('is-folder-dragging'); };
      head.ondragend = () => { this.dragging = null; head.classList.remove('is-folder-dragging'); this.clearDrop(); if (this.refreshAfterDrag) { this.refreshAfterDrag = false; this.refresh(); } };
      head.oncontextmenu = event => { event.preventDefault(); this.onGroupMenu(entry, { x: event.clientX, y: event.clientY }); };
      head.onmouseleave = () => { clearTimeout(this.hoverTimer); this.scheduleHide(); };
      section.append(head);
      if (!this.collapsed.has(entry.key)) {
        const tabs = el('div', 'ws-group-tabs'); for (const tab of entry.tabs) tabs.append(this.tabRow(tab, entry)); section.append(tabs);
        for (const child of entry.children) section.append(draw(child, depth + 1));
      } else {
        const containsActive = node => node.tabs.find(tab => tab.id === this.snapshot.context.tabId) || node.children.map(containsActive).find(Boolean);
        const active = containsActive(entry);
        if (active) { const tabs = el('div', 'ws-group-tabs ws-peek-tabs'); tabs.append(this.tabRow(active, this.model.entries.find(node => node.tabs.some(tab => tab.id === active.id)))); section.append(tabs); }
      }
      return section;
    };
    for (const entry of this.model.roots) this.tree.append(draw(entry));
    if (this.model.other.length) {
      const details = el('details', 'ws-other'); details.append(el('summary', '', '未分组 · ' + this.model.other.length));
      for (const tab of this.model.other) details.append(this.tabRow(tab)); this.tree.append(details);
    }
    this.tree.scrollTop = scroll;
    if (this.scope) { this.markSearchGroup(); this.positionSearch(); }
  }
  markSearchGroup() {
    for (const head of this.tree.querySelectorAll('.ws-group-head')) {
      head.classList.toggle('is-search-target', head.querySelector('.ws-folder')?.dataset.scope === this.scope);
    }
  }
  positionSearch() {
    if (!this.scope || this.popup.hidden || !this.root.classList.contains('ws-drawn')) return;
    const anchor = [...this.tree.querySelectorAll('.ws-folder')].find(button => button.dataset.scope === this.scope)?.parentElement;
    if (!anchor) return;
    const rail = this.root.getBoundingClientRect(), bounds = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const right = viewport ? viewport.offsetLeft + viewport.width : innerWidth;
    const bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
    // The card is beside the rail, not inside its clipping/scroll area.
    const left = Math.max(260, rail.right) + 6, width = Math.max(1, Math.min(282, right - left - 8));
    const maxHeight = Math.max(80, Math.min(420, bottom - 16));
    Object.assign(this.popup.style, { left: left + 'px', width: width + 'px', maxHeight: maxHeight + 'px' });
    const height = this.popup.getBoundingClientRect().height;
    this.popup.style.top = Math.max(8, Math.min(bounds.top + bounds.height / 2 - height / 2, bottom - height - 8)) + 'px';
  }
  showSearch(entry, anchor, focus = false) {
    if (this.suspended || this.commandOpen) return;
    clearTimeout(this.hideTimer); clearTimeout(this.hoverTimer); clearTimeout(this.popupExitTimer); this.popupExitTimer = null;
    this.popup.classList.remove('is-closing');
    if (this.scope !== entry.key) { this.input.value = ''; this.selected.clear(); this.multi = false; }
    this.entry = this.model.byScope.get(entry.key) || entry; this.scope = entry.key;
    const drawn = this.root.classList.contains('ws-drawn');
    this.popup.setAttribute('aria-label', '分组搜索浮窗');
    this.popup.hidden = false;
    this.input.placeholder = 'Search ' + entry.title + '…';
    if (drawn) {
      this.root.classList.add('is-searching');
      this.popup.showPopover();
      this.markSearchGroup(); this.positionSearch();
    } else {
      const top = anchor.getBoundingClientRect().bottom - this.root.getBoundingClientRect().top + 3;
      this.popup.style.top = Math.max(46, Math.min(top, this.root.clientHeight - 430)) + 'px';
      this.popup.style.maxHeight = Math.min(420, Math.max(160, this.root.clientHeight - parseFloat(this.popup.style.top) - 12)) + 'px';
    }
    this.renderSearch(); if (focus) this.input.focus();
  }
  scheduleHide() {
    clearTimeout(this.hideTimer); this.hideTimer = setTimeout(() => {
      if (!this.popup.matches(':hover') && !this.popup.contains(this.root.getRootNode().activeElement || document.activeElement)) this.hideSearch(true);
    }, 220);
  }
  hideSearch(animate = false) {
    clearTimeout(this.hoverTimer); clearTimeout(this.hideTimer); clearTimeout(this.inputTimer); clearTimeout(this.activationTimer);
    if (animate && !this.popup.hidden && this.root.classList.contains('ws-drawn') && !this.root.classList.contains('is-compact') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (this.popupExitTimer) return;
      this.popup.classList.add('is-closing'); this.input.blur();
      this.popupExitTimer = setTimeout(() => { this.popupExitTimer = null; this.hideSearch(); }, 145);
      return;
    }
    clearTimeout(this.popupExitTimer); this.popupExitTimer = null; this.popup.classList.remove('is-closing');
    if (this.popup.matches(':popover-open')) this.popup.hidePopover();
    this.popup.hidden = true; this.root.classList.remove('is-searching'); this.input.blur(); this.results.replaceChildren(); this.items = []; this.resultButtons = []; this.scope = null; this.entry = null; this.selected.clear(); this.markSearchGroup();
  }
  renderSearch() {
    clearTimeout(this.inputTimer);
    if (!this.entry || !this.snapshot || this.popup.hidden) return;
    this.items = searchWorkspace(this.snapshot, this.entry, this.input.value);
    this.results.replaceChildren(); this.resultButtons = [];
    for (const item of this.items) {
      const row = el('button', 'ws-result'); row.type = 'button';
      if (!this.root.classList.contains('ws-drawn')) row.title = item.title + '\n' + item.url;
      row.setAttribute('aria-label', (this.multi ? '勾选 ' : '打开单页 ') + item.title);
      row.dataset.url = item.url; row.dataset.accessedAt = item.accessedAt || 0;
      if (this.multi) { row.setAttribute('aria-pressed', String(this.selected.has(normalizeUrl(item.url)))); row.append(el('span', 'ws-check', this.selected.has(normalizeUrl(item.url)) ? '✓' : '□')); }
      row.append(this.icon(item.url, item.title));
      const text = el('span', 'ws-result-copy'); text.append(el('span', 'ws-result-title', item.title),
        el('span', 'ws-result-detail', this.root.classList.contains('ws-drawn') ? formatRecentAge(item.accessedAt) :
          item.type === 'tab' ? '已打开 · 点选后加入工作区' : '未打开 · 只打开这一页'));
      row.append(text);
      row.onclick = () => {
        if (!this.multi) return this.openOne(item);
        const key = normalizeUrl(item.url); if (this.selected.has(key)) this.selected.delete(key); else if (this.selected.size < 20) this.selected.set(key, item);
        this.updateSelection();
      };
      row.oncontextmenu = event => {
        if (this.multi) return; event.preventDefault();
        if (item.type === 'tab') this.onTabMenu(this.snapshot.tabs.find(tab => tab.id === item.id), this.entry, false, { x: event.clientX, y: event.clientY });
        else if (item.type === 'bookmark') this.onBookmarkMenu(item, this.entry, { x: event.clientX, y: event.clientY });
      };
      this.results.append(row); this.resultButtons.push(row);
    }
    if (!this.items.length) this.results.append(el('div', 'ws-empty', '没有匹配的页面'));
    this.toggle.textContent = this.multi ? '退出多选' : '多选'; this.openSelected.hidden = !this.multi;
    this.openSelected.textContent = '只打开所选（' + this.selected.size + '）'; this.openSelected.disabled = !this.selected.size || this.opening;
    this.searchHint.textContent = '完整目录仅在搜索中显示 · 搜索不会打开整组';
    this.positionSearch();
  }
  updateSelection() {
    for (const row of this.resultButtons || []) {
      const chosen = this.selected.has(normalizeUrl(row.dataset.url));
      if (this.multi) row.setAttribute('aria-pressed', String(chosen));
      const check = row.querySelector('.ws-check'); if (check) check.textContent = chosen ? '✓' : '□';
    }
    this.openSelected.textContent = '只打开所选（' + this.selected.size + '）';
    this.openSelected.disabled = !this.selected.size || this.opening;
  }
  async openOne(item) {
    if (this.opening) return; this.opening = true; const scope = this.scope, peek = this.collapsed.has(scope);
    // Selection feedback is local and immediate. Opening a discarded/remote page
    // and bookkeeping may be slow, but must not keep the search card on screen.
    this.hideSearch();
    try {
      const options = { workspaceScope: scope, peek };
      if (options.peek) await this.bridge.treeToggle?.(scope, false);
      if (item.type === 'tab') await this.bridge.visitWorkspace(scope, item.id, item.title, item.url, options.peek);
      const result = item.type === 'tab' ? await this.bridge.activate(item.id) : item.type === 'library' ?
        await this.bridge.openLibrary(item.libraryId, item.id, options) : await this.bridge.open(item.id, { folderId: item.folderId, groupId: item.groupId, ...options });
      const added = await this.bridge.visitWorkspace(scope, result.tabId, item.title, item.url, this.collapsed.has(scope));
      this.hideSearch(); await this.refresh(); this.status.textContent = result.warning ||
        (added === false ? '已切换另一窗口中的已有页，未迁移到当前工作区' : '只打开所选1页，已加入分组工作区');
    } catch (error) { this.status.textContent = error.message; }
    finally { this.opening = false; }
  }
  async openMany() {
    if (this.opening || !this.selected.size) return; this.opening = true; const scope = this.scope;
    const selected = [...this.selected.values()]; this.hideSearch();
    try {
      const result = await this.bridge.openMany(selected.map(({ type, id, libraryId, folderId, groupId }) => ({ type, id, libraryId, folderId, groupId })));
      for (let i = 0; i < result.results.length; i++) {
        const page = result.results[i];
        await this.bridge.visitWorkspace(scope, page.tabId, result.errors.length ? undefined : selected[i]?.title,
          result.errors.length ? undefined : selected[i]?.url);
      }
      this.collapsed.delete(scope); this.hideSearch(); await this.refresh();
      this.status.textContent = '新增' + result.opened + '页，复用' + result.reused + '页；未选页面保持不动';
    } catch (error) { this.status.textContent = error.message; }
    finally { this.opening = false; this.renderSearch(); }
  }
}
