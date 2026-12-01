import { palettePages, commandItems } from './command-model.mjs';
import { navigationIntent } from './navigation-model.mjs';
import commandStyles from './command.css';
const el = (tag, cls, text) => { const node = document.createElement(tag); node.className = cls || ''; if (text) node.textContent = text; return node; };
const svg = (path, cls) => { const node = el('span', cls); node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`; return node; };
const searchIcon = '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>';
const arrowIcon = '<path d="M5 12h14m-6-6 6 6-6 6"/>';

export class CommandPalette {
  constructor(shadow, bridge, workspace, options = {}) {
    this.bridge = bridge; this.workspace = workspace; this.request = 0; this.options = options; this.buttons = []; this.selected = 0;
    const sheet = new CSSStyleSheet(); sheet.replaceSync(commandStyles); shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
    this.root = el('section', 'ws-command' + (options.newTab ? ' is-newtab' : '')); this.root.hidden = true; this.root.setAttribute('popover', 'manual'); this.root.setAttribute('aria-label', '全局搜索与命令');
    const header = el('div', 'ws-command-head'); this.input = el('input', 'ws-command-input'); this.input.type = 'search';
    this.input.setAttribute('aria-label', '全局搜索或命令'); this.input.placeholder = '搜索或输入网址…'; this.input.autocomplete = 'off'; this.input.spellcheck = false;
    this.input.setAttribute('role', 'combobox'); this.input.setAttribute('aria-autocomplete', 'list'); this.input.setAttribute('aria-expanded', 'true');
    this.input.setAttribute('aria-controls', 'ws-command-list');
    const close = el('button', 'ws-command-close', '×'); close.type = 'button'; close.setAttribute('aria-label', '关闭全局搜索'); close.onclick = () => this.hide();
    header.append(svg(searchIcon, 'ws-command-search-icon'), this.input, close);
    this.results = el('div', 'ws-command-results'); this.results.id = 'ws-command-list'; this.results.setAttribute('role', 'listbox');
    this.status = el('div', 'ws-command-status'); this.status.setAttribute('role', 'status');
    this.root.append(header, this.results, this.status); shadow.append(this.root);
    this.input.oninput = () => { clearTimeout(this.timer); this.selected = 0; this.timer = setTimeout(() => this.render(), 60); };
    this.root.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.hide(); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); clearTimeout(this.timer);
        if (this.renderedQuery !== this.input.value) this.render();
        if (!this.buttons.length) return;
        this.select((this.selected + (event.key === 'ArrowDown' ? 1 : -1) + this.buttons.length) % this.buttons.length);
        this.input.focus(); this.buttons[this.selected]?.scrollIntoView({ block: 'nearest' });
      }
      if (event.key === 'Enter' && event.target === this.input) {
        event.preventDefault(); clearTimeout(this.timer); if (this.renderedQuery !== this.input.value) this.render(); this.buttons[this.selected]?.click();
      }
    };
  }
  async show(query = '', target = null, rename = false, group = null) {
    this.workspace.hideSearch(); this.workspace.commandOpen = true; this.root.hidden = false;
    if (!this.root.matches(':popover-open')) this.root.showPopover(); this.input.value = query;
    this.target = target; this.rename = rename; this.group = group; this.selected = 0; this.status.textContent = ''; this.results.replaceChildren();
    this.input.placeholder = rename ? '输入侧栏显示名称（留空恢复原名）' : '搜索或输入网址…';
    if (!this.options.newTab) this.input.focus();
    const request = ++this.request;
    try { const snapshot = await this.bridge.snapshot(); if (request !== this.request) return; this.snapshot = snapshot; this.render(); if (rename) { this.input.focus(); this.input.select(); } }
    catch (error) { this.status.textContent = error.message; }
  }
  hide(notify = true) {
    ++this.request; this.workspace.commandOpen = false; clearTimeout(this.timer); this.input.blur(); if (this.root.matches(':popover-open')) this.root.hidePopover(); this.root.hidden = true;
    this.results.replaceChildren(); this.snapshot = null; this.buttons = []; this.target = null; this.rename = false; this.group = null; this.input.removeAttribute('aria-activedescendant');
    if (notify) this.options.onDismiss?.();
  }
  select(index) {
    this.selected = Math.max(0, Math.min(index, this.buttons.length - 1));
    this.buttons.forEach((button, i) => { button.classList.toggle('is-selected', i === this.selected); button.setAttribute('aria-selected', String(i === this.selected)); });
    if (this.buttons[this.selected]) this.input.setAttribute('aria-activedescendant', this.buttons[this.selected].id);
    else this.input.removeAttribute('aria-activedescendant');
  }
  render() {
    if (!this.snapshot || this.root.hidden) return;
    const query = this.input.value, commands = this.rename || query.trimStart().startsWith('>');
    this.renderedQuery = query;
    const targetId = this.target?.id ?? this.snapshot.context.commandTabId ?? this.snapshot.context.tabId;
    let items = this.rename ? [{ title: '保存名称', action: 'rename', tabId: targetId, titleValue: query }] : commands ? commandItems(this.snapshot, query, targetId) : palettePages(this.snapshot, query);
    if (this.group) items = [{ title: '恢复最近优先 · ' + this.group.title, action: 'recent', scope: this.group.key, tabId: targetId }];
    this.results.replaceChildren(); this.buttons = [];
    for (const [index, item] of items.entries()) {
      const button = el('button', 'ws-command-result'); button.type = 'button'; button.id = 'ws-command-option-' + index;
      button.setAttribute('aria-label', commands || this.group ? '执行 ' + item.title : item.type === 'web-search' ? '网页搜索 ' + item.title : item.type === 'url' ? '打开网址 ' + item.url : '跳转 ' + item.title);
      const iconWrap = el('span', 'ws-command-icon-wrap');
      if (item.url && !commands && !this.group) { const icon = el('img', 'ws-command-icon'); icon.src = this.bridge.iconUrl(item.url); icon.alt = ''; icon.onerror = () => { icon.remove(); iconWrap.append(svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18"/>', 'ws-command-icon')); }; iconWrap.append(icon); }
      else iconWrap.append(svg(item.type === 'web-search' ? searchIcon : '<path d="m5 8 4 4-4 4m7 0h7"/>', 'ws-command-icon'));
      const copy = el('span', 'ws-command-copy'); copy.append(el('span', 'ws-command-title', item.title));
      if (item.action && item.detail) copy.append(el('span', 'ws-command-detail', item.detail));
      const label = item.action ? '执行命令' : item.label || (item.type === 'tab' ? '切换标签' : item.type === 'recent' ? '重新打开' : '打开页面');
      const action = el('span', 'ws-command-action'); action.append(el('span', 'ws-command-action-label', label), svg(arrowIcon, 'ws-command-arrow'));
      button.append(iconWrap, copy, action); button.onclick = () => this.run(item); button.onpointermove = () => this.select(index); button.onfocus = () => this.select(index);
      this.results.append(button); this.buttons.push(button);
    }
    this.select(this.selected);
    if (!items.length) this.results.append(el('div', 'ws-command-empty', commands ? '没有匹配命令' : '没有匹配结果'));
    const blocked = navigationIntent(query)?.type === 'blocked';
    const commandTarget = this.options.newTab && commands ? this.snapshot.tabs.find(tab => tab.id === targetId)?.title : '';
    this.status.textContent = blocked && !commands ? '仅支持 HTTP/HTTPS 网址，不执行脚本或本地文件' : commands ? (commandTarget ? '操作：' + commandTarget + ' · ' : '') + '↑ ↓ 选择 · Enter 执行 · Esc 关闭' : '↑ ↓ 选择 · Enter 打开 · 输入 > 查看命令';
  }
  async run(item) {
    if (this.busy) return; this.busy = true;
    try {
      if (item.action === 'edit-name') { this.busy = false; return this.show(this.target?.displayTitle || this.target?.title || this.snapshot.tabs.find(tab => tab.id === item.tabId)?.title || '', this.target || { id: item.tabId }, true); }
      if (item.action) await this.bridge.tabAction({ action: item.action, tabId: item.tabId, title: this.rename ? this.input.value : item.titleValue, scope: item.scope, syncBookmark: item.action === 'move' });
      else if (item.type === 'url' || item.type === 'web-search') await this.bridge.navigate(item.url || item.text);
      else {
        const result = item.type === 'tab' ? await this.bridge.activate(item.id) : item.type === 'library' ? await this.bridge.openLibrary(item.libraryId, item.id) :
          item.type === 'favorite' ? await this.bridge.openFavorite(item.url) : item.type === 'recent' ? await this.bridge.openRecent(item.url) : await this.bridge.open(item.id, { folderId: item.folderId, groupId: item.groupId });
        if (item.workspaceScope) await this.bridge.visitWorkspace(item.workspaceScope, result.tabId, item.title, item.sourceUrl || item.url);
      }
      this.hide(false); await this.workspace.refresh();
    } catch (error) { this.status.textContent = error.message; }
    finally { this.busy = false; }
  }
  dispose() { this.hide(false); }
}
