import { GROUP_ICONS, GROUP_COLORS } from './bookmark-manager.mjs';
import menuStyles from './management.css';
const el = (tag, cls, text) => { const node = document.createElement(tag); node.className = cls || ''; if (text !== undefined) node.textContent = text; return node; };
export const iconPaths = {
  folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h18"/>',
  'folder-open': '<path d="M3 8V5a2 2 0 0 1 2-2h5l2 3h6a2 2 0 0 1 2 2M3 8h17a2 2 0 0 1 2 3l-4 9H5L2 10a2 2 0 0 1 1-2"/>',
  code: '<path d="m8 5-6 7 6 7m8-14 6 7-6 7m-3-17-2 20"/>',
  terminal: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 9 3 3-3 3m6 0h6"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  cloud: '<path d="M6 18a5 5 0 0 1-1-10 7 7 0 0 1 13 0 5 5 0 0 1 0 10H6"/>',
  book: '<path d="M3 4h6l3 3 3-3h6v16h-6l-3 2-3-2H3V4m9 3v15"/>',
  star: '<path d="m12 2 3 6 7 1-5 5 1 8-6-4-6 4 1-8-5-5 7-1 3-6"/>',
  tools: '<path d="m4 3 4 4-1 3-3 1-3-4a6 6 0 0 0 7 8l6 6a3 3 0 0 0 4-4l-6-6A6 6 0 0 0 4 3"/>',
};
export function managementIcon(kind = 'folder') { return `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${iconPaths[kind] || iconPaths.folder}</svg>`; }

export class ManagementMenu {
  constructor(shadow, bridge, workspace) {
    this.shadow = shadow; this.bridge = bridge; this.workspace = workspace; this.request = 0;
    const sheet = new CSSStyleSheet(); sheet.replaceSync(menuStyles); shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
    this.root = el('section', 'ws-context-menu'); this.root.hidden = true; this.root.setAttribute('popover', 'manual'); this.root.setAttribute('aria-label', '侧栏管理菜单');
    this.body = el('div', 'ws-menu-body'); this.status = el('div', 'ws-menu-status'); this.status.setAttribute('role', 'status'); this.root.append(this.body, this.status); shadow.append(this.root);
    this.root.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.hide(); }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !['INPUT', 'TEXTAREA'].includes(event.target.tagName)) {
        event.preventDefault(); const buttons = [...this.body.querySelectorAll('button:not([disabled])')]; const index = buttons.indexOf(shadow.activeElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }
    };
    this.resize = () => this.position(); window.addEventListener('resize', this.resize);
  }
  async show(tab, entry, { x, y, rename = false, createRoot = false, bookmark = null, favorite = null } = {}) {
    this.workspace.hideSearch(); this.workspace.commandOpen = true; this.request++; this.tab = tab; this.entry = entry; this.bookmark = bookmark; this.favorite = favorite;
    this.bulkIds = tab && this.workspace.tabSelection?.has(tab.id) ? [...this.workspace.tabSelection] : [];
    this.point = { x: Number.isFinite(x) ? x : 60, y: Number.isFinite(y) ? y : 60 }; this.status.textContent = ''; this.root.hidden = false;
    if (!this.root.matches(':popover-open')) this.root.showPopover();
    if (createRoot) this.editor('新建分组', '', title => this.group('create-root', { title }));
    else if (rename) this.rename(); else this.main();
    this.position();
    if (!rename && !createRoot) this.body.querySelector('button:not([disabled])')?.focus();
  }
  hide() {
    this.request++; this.root.hidden = true; if (this.root.matches(':popover-open')) this.root.hidePopover();
    this.body.replaceChildren(); this.status.textContent = ''; this.tab = this.entry = this.bookmark = this.favorite = null; this.bulkIds = []; this.workspace.commandOpen = false;
  }
  position() {
    if (this.root.hidden) return;
    const bounds = this.root.getBoundingClientRect(), vp = window.visualViewport;
    const width = vp?.width || innerWidth, height = vp?.height || innerHeight;
    this.root.style.left = Math.max(8, Math.min(this.point.x, width - bounds.width - 8)) + 'px';
    this.root.style.top = Math.max(8, Math.min(this.point.y, height - bounds.height - 8)) + 'px';
  }
  heading(text, back = false) { const head = el('div', 'ws-menu-title'); if (back) { const button = el('button', 'ws-menu-back', '‹'); button.setAttribute('aria-label', '返回管理菜单'); button.onclick = () => this.main(); head.append(button); } head.append(el('span', '', text)); this.body.append(head); }
  item(title, action, { danger = false, disabled = false } = {}) {
    const button = el('button', 'ws-menu-item' + (danger ? ' is-danger' : ''), title); button.type = 'button'; button.setAttribute('role', 'menuitem'); button.disabled = disabled;
    button.onclick = () => action(); this.body.append(button); return button;
  }
  line() { this.body.append(el('hr', 'ws-menu-line')); }
  main() {
    this.body.replaceChildren(); this.body.setAttribute('role', 'menu');
    const tab = this.tab, entry = this.entry;
    if (this.favorite) {
      this.heading(this.favorite.title);
      this.item('重命名常用入口…', () => this.editor('重命名常用入口', this.favorite.title, title => this.run(() => this.bridge.favoriteAction({ action: 'rename', url: this.favorite.url, title }))));
      this.item('复制链接', () => this.run(async () => ({ text: this.favorite.url }), true));
      this.item('移除常用入口（保留网页）', () => this.run(() => this.bridge.favoriteAction({ action: 'remove', url: this.favorite.url })), { danger: true });
      return;
    }
    if (this.bulkIds?.length > 1) {
      this.heading('已选 ' + this.bulkIds.length + ' 个标签');
      this.item('复制所选链接', () => this.bulk('copy-links', {}, true));
      this.item('移动所选到分组…', () => this.destinations(parentId => this.bulk('move', { scope: 'f:' + parentId }), false, true));
      this.item('所选保存为新分组…', () => this.editor('保存所选为新分组', '', title => this.bulk('save-folder', { title })));
      return;
    }
    if (!tab && !entry && !this.bookmark) { this.editor('新建分组', '', title => this.group('create-root', { title })); return; }
    if (this.bookmark) {
      this.heading(this.bookmark.title);
      this.item('添加到常用入口', () => this.run(() => this.bridge.favoriteAction({ action: 'add', type: 'bookmark', id: this.bookmark.id })));
      this.item('重命名书签…', () => this.editor('重命名书签', this.bookmark.title, title => this.page('rename', { title })));
      this.item('复制链接', () => this.page('copy-link', {}, true));
      this.item('复制书签', () => this.page('duplicate'));
      this.item('移动书签到…', () => this.destinations(parentId => this.page('move', { parentId })));
      this.line(); this.item('删除书签', () => this.page('delete'), { danger: true });
    } else if (tab) {
      this.heading(tab.displayTitle || tab.title || '标签');
      this.item('重命名显示名…', () => this.rename());
      this.item('添加到常用入口', () => this.run(() => this.bridge.favoriteAction({ action: 'add', tabId: tab.id })));
      this.item(tab.pinned ? '取消固定' : '固定标签', () => this.tabAction(tab.pinned ? 'unpin' : 'pin'));
      this.item('复制链接', () => this.run(async () => ({ text: tab.url || tab.pendingUrl }), true));
      this.item('移动到分组…', () => this.destinations(parentId => this.tabAction('move', { scope: 'f:' + parentId, syncBookmark: true }), false, true));
      this.line(); this.item('保存书签到…', () => this.destinations(parentId => this.page('save', { parentId })));
      this.item('重命名书签…', () => this.editor('重命名书签', tab.displayTitle || tab.title, title => this.page('rename', { title })));
      this.item('复制书签', () => this.page('duplicate'));
      this.item('删除书签（保留网页）', () => this.page('delete'), { danger: true });
      this.line(); this.item('关闭标签', () => this.tabAction('close'), { danger: true });
    } else {
      this.heading(entry.title);
      if (!entry.folderId) this.item('保存为书签分组', () => this.group('save-folder'));
      else {
        this.item('新建子分组…', () => this.editor('新建子分组', '', title => this.group('create-child', { title })));
        this.item('重命名…', () => this.rename());
        this.item('复制分组…', () => this.editor('复制分组', entry.title + ' · 副本', title => this.group('duplicate', { title })));
        this.item('移动到…', () => this.destinations(parentId => this.group('move', { parentId }), true));
      }
      this.item('复制全部链接', () => this.group('copy-links', {}, true));
      this.line(); this.item('更改图标与颜色…', () => this.icons());
      this.item('恢复最近优先', () => this.run(() => this.bridge.groupAction({ action: 'recent', scope: entry.key })));
      if (entry.folderId) { this.line(); this.item('删除书签分组（保留网页）', () => this.group('delete'), { danger: true }); }
      this.line(); this.item('新建分组…', () => this.editor('新建分组', '', title => this.group('create-root', { title })));
    }
    this.position();
  }
  rename() {
    if (this.tab) this.editor('重命名显示名', this.tab.displayTitle || this.tab.title || '', title => this.tabAction('rename', { title }));
    else this.editor('重命名分组', this.entry.title, title => this.group('rename', { title }));
  }
  editor(title, value, save) {
    this.body.replaceChildren(); this.body.removeAttribute('role'); this.heading(title, true);
    const form = el('form', 'ws-menu-form'), input = el('input', 'ws-menu-input'); input.type = 'text'; input.value = value; input.maxLength = 120; input.setAttribute('aria-label', '管理名称');
    const button = el('button', 'ws-menu-save', '保存'); button.type = 'submit'; form.append(input, button); form.onsubmit = event => { event.preventDefault(); save(input.value); };
    this.body.append(form); this.position(); input.focus(); input.select();
  }
  destinations(move, folderMove = false, tabMove = false) {
    this.body.replaceChildren(); this.heading('移动到分组', true);
    const filter = el('input', 'ws-menu-input'); filter.placeholder = '搜索目标分组'; filter.setAttribute('aria-label', '搜索目标分组');
    const list = el('div', 'ws-menu-destinations'); this.body.append(filter, list);
    const snapshot = this.workspace.snapshot, all = [];
    const excluded = new Set(); const visitExclude = node => { excluded.add(String(node.id)); for (const child of node.children || []) visitExclude(child); };
    const walk = (node, path = []) => { if (!node.url && node.id !== '0' && !node.unmodifiable && (!tabMove || node.parentId !== '0')) all.push({ id: node.id, path: [...path, node.title].filter(Boolean).join(' / ') }); for (const child of node.children || []) walk(child, [...path, node.title].filter(Boolean)); };
    if (folderMove && this.entry?.folderId) { const seek = node => { if (String(node.id) === this.entry.folderId) visitExclude(node); else node.children?.forEach(seek); }; snapshot.tree.forEach(seek); }
    snapshot.tree.forEach(node => walk(node));
    const render = () => { list.replaceChildren(); for (const target of all.filter(target => !excluded.has(String(target.id)) && target.path.toLocaleLowerCase().includes(filter.value.toLocaleLowerCase())).slice(0, 80)) {
      const button = el('button', 'ws-menu-item', target.path); button.type = 'button'; button.setAttribute('role', 'menuitem'); button.onclick = () => move(target.id); list.append(button);
    } this.position(); };
    filter.oninput = render; render(); filter.focus();
  }
  icons() {
    this.body.replaceChildren(); this.heading('更改图标与颜色', true);
    let icon = this.entry.style?.icon || 'folder', color = this.entry.style?.color || 'purple';
    const grid = el('div', 'ws-menu-icons'), colors = el('div', 'ws-menu-colors');
    for (const kind of GROUP_ICONS) { const button = el('button', 'ws-menu-icon'); button.innerHTML = managementIcon(kind); button.type = 'button'; button.setAttribute('aria-label', '图标 ' + kind); button.onclick = () => { icon = kind; this.root.querySelectorAll('.ws-menu-icon').forEach(n => n.classList.toggle('is-picked', n === button)); }; button.classList.toggle('is-picked', icon === kind); grid.append(button); }
    for (const value of GROUP_COLORS) { const button = el('button', 'ws-menu-color'); button.type = 'button'; button.dataset.color = value; button.setAttribute('aria-label', '颜色 ' + value); button.onclick = () => { color = value; this.root.querySelectorAll('.ws-menu-color').forEach(n => n.classList.toggle('is-picked', n === button)); }; button.classList.toggle('is-picked', color === value); colors.append(button); }
    this.body.append(grid, colors); this.item('保存图标', () => this.group('icon', { icon, color })); this.position();
  }
  bulk(action, extra = {}, clipboard = false) { const tabIds = [...this.bulkIds]; return this.run(async () => { const result = await this.bridge.bulkAction({ action, tabIds, ...extra }); if (!clipboard) this.workspace.clearTabSelection(); return result; }, clipboard); }
  group(action, extra = {}, clipboard = false) { return this.run(() => this.bridge.groupAction({ action, scope: this.entry?.key, ...extra }), clipboard); }
  page(action, extra = {}, clipboard = false) { return this.run(() => this.bridge.bookmarkAction({ action, type: this.bookmark ? 'bookmark' : 'tab', id: this.bookmark?.id || this.tab?.id, scope: this.entry?.key, ...extra }), clipboard); }
  tabAction(action, extra = {}) { return this.run(async () => { const result = await this.bridge.tabAction({ action, tabId: this.tab.id, ...extra }); if (action === 'move' && extra.scope) this.workspace.collapsed.delete(extra.scope); return result; }); }
  async copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch { const input = el('textarea', 'ws-copy-text'); input.value = text; this.root.append(input); input.focus(); input.select(); const success = document.execCommand('copy'); input.remove(); if (!success) throw Error('复制失败，请检查浏览器剪贴板权限'); }
  }
  async run(work, clipboard = false) {
    if (this.busy) return; this.busy = true; const request = this.request;
    try { const result = await work(); if (clipboard) await this.copy(result.text); if (request === this.request) { this.hide(); await this.workspace.refresh(); } }
    catch (error) { if (request === this.request) { this.status.textContent = error.message; this.position(); } }
    finally { this.busy = false; }
  }
  dispose() { this.hide(); }
  destroy() { this.hide(); window.removeEventListener('resize', this.resize); this.root.remove(); }
}
