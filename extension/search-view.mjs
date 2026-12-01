import styles from './search.css';
import { searchPages, prepareSearch } from './search.mjs';
import { isPageUrl } from './core.mjs';
import { searchDirectories } from './directories.mjs';
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
export class SearchPopup {
  constructor(root, bridge, { onOpen = () => {}, onClose = onOpen, panel = false } = {}) {
    this.root = root; this.bridge = bridge; this.onOpen = onOpen; this.onClose = onClose; this.panel = panel;
    this.query = ''; this.scope = ''; this.selected = 0; this.request = 0;
    this.directoryQuery = ''; this.browseDirectories = panel; this.suspended = false;
    this.checked = new Map(); this.multi = false;
    const sheet = new CSSStyleSheet(); sheet.replaceSync(styles);
    const owner = root.getRootNode(); owner.adoptedStyleSheets = [...owner.adoptedStyleSheets, sheet];
    root.classList.add('sp');
    const header = el('header', 'sp-header');
    if (panel) root.classList.add('sp-panel');
    header.append(el('strong', '', panel ? '分组目录 · 按需打开' : '搜索标签页'));
    const close = el('button', 'sp-close', '×'); close.type = 'button';
    close.setAttribute('aria-label', panel ? '关闭目录面板' : '关闭搜索'); close.onclick = () => this.onClose();
    header.append(close);
    const search = el('div', 'sp-search'); search.append(el('span', 'sp-glass', '⌕'));
    this.input = el('input'); this.input.type = 'search'; this.input.placeholder = '搜索标题、网址或分组…';
    this.input.setAttribute('aria-label', '搜索标签页与收藏'); this.input.autocomplete = 'off';
    this.input.oninput = () => { this.query = this.input.value; this.selected = 0;
      clearTimeout(this.inputTimer); this.inputTimer = setTimeout(() => this.render(), 60); };
    search.append(this.input);
    this.select = el('select', 'sp-scope'); this.select.setAttribute('aria-label', '搜索范围');
    this.select.onchange = () => { this.scope = this.select.value; this.selected = 0; this.render(); this.input.focus(); };
    this.results = el('div', 'sp-results');
    this.actions = el('div', 'sp-actions');
    this.toggle = el('button', 'native-control', '多选'); this.toggle.type = 'button';
    this.toggle.onclick = () => { this.multi = !this.multi; if (!this.multi) this.checked.clear(); this.render(); };
    this.openChecked = el('button', 'native-control'); this.openChecked.type = 'button';
    this.openChecked.onclick = () => this.openSelection();
    this.selectionNote = el('span', 'native-state');
    this.actions.append(this.toggle, this.openChecked, this.selectionNote);
    this.message = el('div', 'sp-message'); this.message.setAttribute('role', 'status');
    this.footer = el('footer', 'sp-footer');
    if (panel) {
      this.back = el('button', 'native-control', '‹ 全部分组'); this.back.type = 'button';
      this.back.onclick = () => { this.browseDirectories = true; this.scope = ''; this.query = this.directoryQuery;
        this.input.value = this.query; this.selected = 0; this.render(); this.input.focus(); };
      this.location = el('div', 'sp-location'); this.location.append(this.back);
      this.directoryNote = el('div', 'sp-directory-note', '点击分组只展示页面目录，不会打开整组');
      root.append(header, search, this.location, this.directoryNote, this.select, this.actions, this.results, this.message, this.footer);
    } else root.append(header, search, this.select, this.actions, this.results, this.message, this.footer);
    this.onKey = event => this.key(event); root.addEventListener('keydown', this.onKey);
  }
  async show() {
    this.suspended = false;
    await this.refresh();
    if (this.suspended) return;
    this.input.focus({ preventScroll: true });
    if (!this.unsubscribe) this.unsubscribe = this.bridge.subscribe?.(() => this.refresh());
  }
  refresh() {
    if (this.suspended) return Promise.resolve();
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.readSnapshot().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  async readSnapshot() {
    const request = ++this.request;
    try {
      const snapshot = await this.bridge.snapshot();
      if (request !== this.request) return;
      this.snapshot = snapshot;
      this.makeScopes(); this.render();
    } catch (error) { if (request === this.request) this.message.textContent = error.message; }
  }
  dispose() {
    this.suspended = true; ++this.request; clearTimeout(this.inputTimer); this.inputTimer = null;
    this.unsubscribe?.(); this.unsubscribe = null;
    this.checked.clear(); this.items = []; this.buttons = []; this.snapshot = null;
    this.results.replaceChildren(); this.select.replaceChildren();
  }
  makeScopes() {
    const data = prepareSearch(this.snapshot);
    this.select.replaceChildren();
    const all = el('option', '', '全部标签页与收藏'); all.value = ''; this.select.append(all);
    for (const [label, nodes, prefix] of [['已打开的Chrome分组', data.groups, 'g:'], ['书签文件夹 · 按需打开', data.folders, 'f:'], ['本机分组目录 · 按需打开', data.libraries, 'l:']]) {
      const group = el('optgroup'); group.label = label;
      for (const node of nodes) {
        const title = prefix === 'f:' ? [...data.index.paths.get(String(node.id)).slice(1), node.title].join(' / ') :
          prefix === 'l:' ? node.title + ' · ' + node.pages.length + '页' :
          (node.title || '未命名分组') + (node.windowId === this.snapshot.context.windowId ? '' : ' · 其他窗口');
        const duplicate = prefix === 'g:' && nodes.filter(item =>
          item.title === node.title && item.windowId === node.windowId).length > 1;
        const first = this.snapshot.tabs.find(tab => tab.groupId === node.id);
        const option = el('option', '', title + (duplicate ?
          ' · ' + (first?.title || first?.url || '分组 ' + node.id) : ''));
        option.value = prefix + node.id; group.append(option);
      }
      this.select.append(group);
    }
    if (![...this.select.options].some(option => option.value === this.scope)) this.scope = '';
    this.select.value = this.scope;
  }
  render({ reuseResults = false } = {}) {
    clearTimeout(this.inputTimer); this.inputTimer = null;
    if (!this.snapshot || this.suspended) return;
    if (this.panel) {
      this.select.hidden = true; this.location.hidden = this.browseDirectories;
      this.directoryNote.textContent = this.browseDirectories ? '点击分组只展示页面目录，不会打开整组' :
        '点单页只开一页；多选只开勾选项，其他页面保持不动';
      this.actions.hidden = this.browseDirectories;
      this.input.placeholder = this.browseDirectories ? '搜索分组或组内页面…' : '在此分组中搜索页面…';
      if (this.browseDirectories) { this.renderDirectories(); return; }
    }
    if (reuseResults && this.items) {
      this.buttons.forEach((row, i) => {
        const item = this.items[i], checked = this.checked.has(this.itemKey(item));
        row.setAttribute('aria-pressed', String(checked)); row.querySelector('.sp-check').textContent = checked ? '✓' : '□';
      });
      this.renderActions(); return;
    }
    const data = searchPages(this.snapshot, this.query, this.scope);
    this.items = data.items; this.selected = Math.max(0, Math.min(this.selected, this.items.length - 1));
    this.results.replaceChildren(); this.buttons = [];
    for (const [i, item] of this.items.entries()) {
      const row = el('button', 'sp-row'); row.type = 'button';
      row.setAttribute('aria-label', (this.multi ? '选择 ' : item.type === 'tab' ? '切换到 ' : '打开 ') + item.title);
      row.disabled = item.type !== 'tab' && !isPageUrl(item.url);
      if (this.multi) { row.setAttribute('aria-pressed', String(this.checked.has(this.itemKey(item)))); row.append(el('span', 'sp-check', this.checked.has(this.itemKey(item)) ? '✓' : '□')); }
      row.title = item.title + '\n' + item.url;
      const symbol = el('span', 'sp-icon', item.title.slice(0, 1));
      const icon = this.bridge.iconUrl?.(item.url);
      if (icon) {
        const image = el('img'); image.src = icon; image.alt = ''; image.loading = 'lazy';
        image.onerror = () => { symbol.textContent = item.title.slice(0, 1); };
        symbol.replaceChildren(image);
      }
      const copy = el('span', 'sp-copy'); copy.append(el('span', 'sp-title', item.title));
      const detail = el('span', 'sp-detail', item.detail + ' · ' + item.url);
      if (item.color) detail.dataset.color = item.color;
      copy.append(detail);
      row.append(symbol, copy, el('span', 'sp-badge', item.type === 'tab' ? '已打开' : '打开'));
      row.onclick = () => this.multi ? this.selectItem(item) : this.open(item);
      row.onfocus = () => { this.selected = i; this.highlight(); };
      this.buttons.push(row); this.results.append(row);
    }
    if (!this.items.length) this.results.append(el('div', 'sp-empty', '没有匹配的页面'));
    this.footer.textContent = data.total + ' 项' + (data.total > 150 ? ' · 继续输入以缩小范围' :
      this.multi ? ' · ↑↓ 选择 · Enter 勾选 · Esc 关闭' : ' · ↑↓ 选择 · Enter 打开 · Esc 关闭');
    this.highlight(); this.renderActions();
  }
  renderDirectories() {
    this.items = searchDirectories(this.snapshot, this.query);
    this.selected = Math.max(0, Math.min(this.selected, this.items.length - 1));
    this.results.replaceChildren(); this.buttons = [];
    for (const [i, entry] of this.items.entries()) {
      const row = el('button', 'sp-row sp-directory'); row.type = 'button'; row.dataset.scope = entry.scope;
      row.setAttribute('aria-label', '查看分组 ' + entry.title);
      const symbol = el('span', 'sp-icon', '▤'); if (entry.color) symbol.dataset.color = entry.color;
      const copy = el('span', 'sp-copy'); copy.append(el('span', 'sp-title', entry.title),
        el('span', 'sp-detail', entry.source + (entry.matches === null ? '' : ' · 匹配' + entry.matches + '页')));
      row.append(symbol, copy, el('span', 'sp-badge', entry.count + '页 ›'));
      row.onclick = () => this.chooseDirectory(entry);
      row.onfocus = () => { this.selected = i; this.highlight(); };
      this.buttons.push(row); this.results.append(row);
    }
    if (!this.items.length) this.results.append(el('div', 'sp-empty', '没有匹配的分组；未记录的已关闭保存组无法列出'));
    this.footer.textContent = this.items.length + ' 个目录 · Enter 查看，不打开页面';
    this.highlight();
  }
  chooseDirectory(entry) {
    this.directoryQuery = this.query; this.scope = entry.scope; this.browseDirectories = false;
    this.query = entry.pageQuery || ''; this.input.value = this.query; this.selected = 0; this.render(); this.input.focus();
    this.back.textContent = '‹ 全部分组 · ' + entry.title;
    this.message.textContent = '已显示目录，尚未打开任何页面';
  }
  itemKey(item) { return item.type + ':' + item.id + ':' + (item.libraryId || ''); }
  selectItem(item) {
    const key = this.itemKey(item);
    if (this.checked.has(key)) this.checked.delete(key);
    else if (this.checked.size < 20) this.checked.set(key, item);
    else { this.message.textContent = '每次最多选择20页'; return; }
    this.render({ reuseResults: true });
  }
  renderActions() {
    this.toggle.textContent = this.multi ? '退出多选' : '多选';
    this.openChecked.hidden = !this.multi;
    this.openChecked.disabled = this.opening || !this.checked.size;
    this.openChecked.textContent = `只打开所选（${this.checked.size}）`;
    this.selectionNote.textContent = this.multi ? '跨搜索保留勾选 · 最多20页' : '只开单页，不恢复整组';
  }
  async openSelection() {
    if (this.opening || !this.checked.size) return;
    this.opening = true; this.renderActions(); this.message.textContent = '只打开所选页面…';
    try {
      const items = [...this.checked.values()].map(({ type, id, libraryId, folderId, groupId }) => ({ type, id, libraryId, folderId, groupId }));
      const result = await this.bridge.openMany(items);
      this.checked.clear(); this.message.textContent = `新增${result.opened}页，复用${result.reused}页` +
        (result.errors.length ? `，${result.errors.length}项失败：${result.errors[0].error}` : '；其他页面未打开');
      await this.refresh();
      this.message.textContent = `新增${result.opened}页，复用${result.reused}页` +
        (result.errors.length ? `，${result.errors.length}项失败：${result.errors[0].error}` : '；其他页面未打开');
    } catch (error) { this.message.textContent = error.message; }
    finally { this.opening = false; this.renderActions(); }
  }
  highlight() {
    this.buttons?.forEach((button, i) => button.classList.toggle('sp-selected', i === this.selected));
  }
  key(event) {
    if (event.isComposing || !['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key)) return;
    if (event.target === this.select && event.key !== 'Escape') return;
    if (event.key === 'Enter' && event.target.tagName === 'BUTTON') return;
    if (event.key !== 'Escape' && this.inputTimer) this.render();
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { this.onClose(); return; }
    if (event.key === 'Enter') { if (this.items[this.selected]) {
      if (this.panel && this.browseDirectories) this.chooseDirectory(this.items[this.selected]);
      else this.multi ? this.selectItem(this.items[this.selected]) : this.open(this.items[this.selected]);
    } return; }
    this.selected = Math.max(0, Math.min(this.items.length - 1, this.selected + (event.key === 'ArrowDown' ? 1 : -1)));
    this.highlight(); this.buttons[this.selected]?.scrollIntoView({ block: 'nearest' });
  }
  async open(item) {
    if (this.opening || (item.type !== 'tab' && !isPageUrl(item.url))) return;
    this.opening = true; this.message.textContent = '正在打开…';
    try {
      const result = item.type === 'tab' ? await this.bridge.activate(item.id) : item.type === 'library' ?
        await this.bridge.openLibrary(item.libraryId, item.id) : await this.bridge.open(item.id, { folderId: item.folderId, groupId: item.groupId });
      if (result.warning) this.message.textContent = result.warning;
      else { this.message.textContent = this.panel ? (result.reused ? '已切换已有页面，没有新增其他页面' : '已打开1页，其他页面未打开') : '';
        this.onOpen(result); if (this.panel) await this.refresh(); }
    } catch (error) { this.message.textContent = error.message; }
    finally { this.opening = false; }
  }
}
