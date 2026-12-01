import { WorkspaceSidebar } from './workspace-view.mjs';
import { createRailLayout, restoreOrphanRailLayout } from './rail-layout.mjs';
import railStyles from './rail.css';
import { CommandPalette } from './command-view.mjs';
import { ManagementMenu } from './management-view.mjs';

function mount() {
  // Loading/complete/activation can converge. Keep the current user's hover state.
  if (globalThis.__lightDrawnRail) { globalThis.__lightDrawnRail.show(); return; }
  if (!document.documentElement) {
    if (globalThis.__lightDrawnBoot) return;
    const boot = new MutationObserver(() => { if (document.documentElement) { boot.disconnect(); delete globalThis.__lightDrawnBoot; mount(); } });
    globalThis.__lightDrawnBoot = boot; boot.observe(document, { childList:true }); return;
  }
  const host = document.createElement('div'); host.id = 'light-drawn-sidebar';
  // Retired contexts cannot clean after reload. Restore their exact owned styles.
  restoreOrphanRailLayout();
  document.getElementById('light-drawn-sidebar')?.remove(); document.getElementById('light-drawn-rail-spacing')?.remove();
  document.getElementById('light-drawn-motion')?.remove(); document.documentElement.removeAttribute('data-light-rail-transition');
  host.style.cssText = 'position:fixed!important;left:0!important;top:0!important;bottom:0!important;width:var(--light-drawn-offset,56px)!important;z-index:2147483646!important;display:block!important;margin:0!important;padding:0!important;border:0!important;';
  const shadow = host.attachShadow({ mode: typeof __LIGHT_RAIL_TEST_OPEN__ !== 'undefined' && __LIGHT_RAIL_TEST_OPEN__ ? 'open' : 'closed' }), root = document.createElement('aside'); shadow.append(root);
  document.documentElement.append(host);
  const listeners = new Set();
  const request = async (type, payload) => {
    try {
      const reply = await chrome.runtime.sendMessage({ type, payload });
      if (!reply?.ok) throw Error(reply?.error || '扩展未响应'); return reply.value;
    } catch (error) { if (error.message?.includes('Extension context invalidated')) cleanup(); throw error; }
  };
  const bridge = {
    snapshot: () => request('snapshot'), activate: id => request('activate', { id }),
    open: (id, options = {}) => request('open', { id, ...options }),
    openLibrary: (libraryId, id, options = {}) => request('openLibrary', { libraryId, id, ...options }),
    openMany: items => request('openMany', { items }),
    favoriteAction: payload => request('favoriteAction', payload),
    openFavorite: url => request('openFavorite', { url }),
    bulkAction: payload => request('bulkAction', payload),
    undoAction: () => request('undoAction'),
    tabAction: payload => request('tabAction', payload),
    treeToggle: (scope, expanded) => request('treeToggle', { scope, expanded }),
    groupAction: payload => request('groupAction', payload),
    bookmarkAction: payload => request('bookmarkAction', payload),
    openRecent: url => request('openRecent', { url }),
    navigate: text => request('navigate', { text }),
    visitWorkspace: (scope, tabId, title, sourceUrl, peek) => request('visitWorkspace', { scope, tabId, title, sourceUrl, peek }),
    iconUrl: url => /^https?:/.test(url || '') ? chrome.runtime.getURL('_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32' : null,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  let layout = createRailLayout(host), closed = false, expanded = false, collapseTimer, visibilityVersion = 0, pointer, scrollTimer, scrollUntil = 0;
  const pointInside = node => {
    if (!pointer || node.hidden || node === view.popup && !node.matches(':popover-open')) return false;
    const rect = node.getBoundingClientRect();
    return pointer.x >= rect.left && pointer.x < rect.right && pointer.y >= rect.top && pointer.y < rect.bottom;
  };
  const pointerInside = () => Boolean(pointer && (pointInside(host) || pointInside(view.popup)));
  const trackPointer = event => {
    // Pointer movement/down is authoritative; mouseenter/leave can be generated
    // by capture, scrolling, or reconstructed DOM without any user movement.
    pointer = { x:event.clientX, y:event.clientY };
    if (document.visibilityState !== 'visible' || event.type !== 'pointermove') return;
    if (pointerInside()) { clearTimeout(collapseTimer); collapseTimer = null; if (!expanded) setExpanded(true); }
    else if (expanded) scheduleCollapse();
  };
  const scrolling = () => performance.now() < scrollUntil;
  const pageScroll = event => {
    if (event.composedPath().includes(host)) return; // rail/popover scrolling is local
    // Native wheel delivery may move the cursor without a pointermove first.
    // Unlike scroll/retarget events, wheel coordinates describe real input.
    if (event.type === 'wheel') pointer = { x:event.clientX, y:event.clientY };
    scrollUntil = performance.now() + 180;
    clearTimeout(collapseTimer); collapseTimer = null; clearTimeout(scrollTimer);
    layout?.interruptCapture();
    scrollTimer = setTimeout(() => {
      scrollUntil = 0;
      if (closed || document.visibilityState !== 'visible') return;
      if (pointerInside()) setExpanded(true); else if (expanded) scheduleCollapse();
    }, 190);
  };
  document.addEventListener('pointermove', trackPointer, {capture:true,passive:true});
  document.addEventListener('scroll', pageScroll, {capture:true,passive:true});
  document.addEventListener('wheel', pageScroll, {capture:true,passive:true});
  let palette, menu;
  const view = new WorkspaceSidebar(root, bridge, {
    onClose: () => { request('drawnDisable').catch(() => {}); cleanup(); },
    onTabMenu: (tab, entry, rename = false, point = {}) => { setExpanded(true); palette.hide(false); menu.show(tab, entry, { ...point, rename }); },
    onGroupMenu: (entry, point) => { setExpanded(true); palette.hide(false); menu.show(null, entry, point); },
    onBookmarkMenu: (bookmark, entry, point) => { setExpanded(true); palette.hide(false); menu.show(null, entry, { ...point, bookmark }); },
  });
  palette = new CommandPalette(shadow, bridge, view);
  menu = new ManagementMenu(shadow, bridge, view);
  view.onFavoriteMenu = (favorite, point) => { setExpanded(true); palette.hide(false); menu.show(null, null, { ...point, favorite }); };
  const sheet = new CSSStyleSheet(); sheet.replaceSync(railStyles); shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
  root.classList.add('ws-drawn', 'is-compact'); root.setAttribute('aria-label', '自绘标签侧栏');
  view.popup.setAttribute('popover', 'manual');
  const positionSearch = () => view.positionSearch();
  window.addEventListener('resize', positionSearch);
  window.visualViewport?.addEventListener('resize', positionSearch);
  window.visualViewport?.addEventListener('scroll', positionSearch);
  const header = root.querySelector('.ws-header'); header.querySelector('strong')?.remove(); view.hint.remove();
  const mark = document.createElement('button'); mark.className = 'rail-mark'; mark.type = 'button';
  mark.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>';
  mark.setAttribute('aria-label', '展开自绘标签侧栏'); mark.setAttribute('aria-expanded', 'false'); mark.onclick = () => setExpanded(!expanded); header.prepend(mark);
  const search = document.createElement('button'); search.className = 'ws-global-search ws-icon-button'; search.type = 'button';
  search.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></svg>';
  search.setAttribute('aria-label', '全局搜索与命令'); search.onclick = () => { menu.hide(); palette.show(); }; header.insertBefore(search, header.lastElementChild);
  const add = document.createElement('button'); add.type = 'button'; add.className = 'ws-new-group'; add.textContent = '+'; add.setAttribute('aria-label', '新建书签分组');
  add.onclick = event => { palette.hide(false); menu.show(null, null, { x: event.clientX, y: event.clientY, createRoot: true }); }; header.insertBefore(add, search);
  const originalSearch = view.showSearch.bind(view);
  view.showSearch = (...args) => { setExpanded(true); originalSearch(...args); };
  function setExpanded(value, animate = true, immediate = false) {
    if (closed || !immediate && scrolling()) return; clearTimeout(collapseTimer); collapseTimer = null;
    if (immediate) { clearTimeout(scrollTimer); scrollUntil = 0; }
    if (expanded === value) return;
    expanded = value;
    const render = () => root.classList.toggle('is-compact', !value);
    mark.setAttribute('aria-label', value ? '收起自绘标签侧栏' : '展开自绘标签侧栏');
    mark.setAttribute('aria-expanded', String(value));
    const settled = () => { if (expanded && !pointerInside()) scheduleCollapse(); };
    if (layout) layout.resize(value ? 260 : 56, { animate, render, settled, interrupt: immediate, capture: !immediate }); else render();
    if (!value) view.hideSearch();
  }
  function scheduleCollapse() {
    // One deadline per exit, not one deadline per outside pointermove. Otherwise
    // simply moving around the website postpones closing indefinitely.
    if (collapseTimer || !expanded) return;
    collapseTimer = setTimeout(() => {
      collapseTimer = null;
      if (scrolling() || layout?.isAnimating() || pointerInside() || !view.popup.hidden && view.popup.contains(shadow.activeElement) || !palette.root.hidden || !menu.root.hidden) return;
      setExpanded(false);
    }, 220);
  }
  root.onmouseenter = () => { if (pointerInside()) { clearTimeout(collapseTimer); collapseTimer = null; setExpanded(true); } };
  root.onmouseleave = () => { if (!pointerInside()) scheduleCollapse(); };
  view.popup.addEventListener('mouseenter', () => { clearTimeout(collapseTimer); collapseTimer = null; });
  view.popup.addEventListener('mouseleave', scheduleCollapse);
  host.addEventListener('focusout', scheduleCollapse);
  host.addEventListener('focusin', () => { clearTimeout(collapseTimer); collapseTimer = null; });
  const outside = event => {
    trackPointer(event);
    if (!event.composedPath().includes(host)) {
      view.hideSearch(); palette.hide(false); menu.hide();
      // An explicit page click wins over hover/focus/scroll debounce and queued
      // paint capture. Close only our UI; do not consume or move page focus.
      setExpanded(false, true, true);
    }
  };
  document.addEventListener('pointerdown', outside, true);
  const incoming = (message, _sender, respond) => {
    if (message.type === 'drawnPresence') { respond({ visible: !closed && Boolean(layout) && document.visibilityState === 'visible' }); return false; }
    if (message.type === 'drawnRefresh' && document.visibilityState === 'visible') listeners.forEach(fn => fn());
    if (message.type === 'drawnRemove') cleanup();
    if (message.type === 'drawnCommand' && document.visibilityState === 'visible') { setExpanded(true); menu.hide(); palette.show(); }
  };
  chrome.runtime.onMessage.addListener(incoming);
  async function visibility() {
    if (closed) return;
    const version = ++visibilityVersion;
    if (document.visibilityState !== 'visible') {
      document.removeEventListener('pointermove',trackPointer,true); document.removeEventListener('scroll',pageScroll,true); document.removeEventListener('wheel',pageScroll,true);
      clearTimeout(scrollTimer); scrollUntil = 0; pointer = null;
      palette.dispose(); menu.dispose(); view.dispose(); layout?.dispose(); layout = null; setExpanded(false); return;
    }
    try {
      const status = await request('drawnStatus');
      // Early navigation and fast tab switches may cross while status is pending.
      if (closed || version !== visibilityVersion || document.visibilityState !== 'visible') return;
      if (!status?.enabled) { cleanup(); return; }
      document.addEventListener('pointermove',trackPointer,{capture:true,passive:true});
      document.addEventListener('scroll',pageScroll,{capture:true,passive:true}); document.addEventListener('wheel',pageScroll,{capture:true,passive:true});
      layout ||= createRailLayout(host); await view.show();
    } catch { if (version === visibilityVersion) cleanup(); }
  }
  document.addEventListener('visibilitychange', visibility);
  function cleanup() {
    if (closed) return; closed = true; clearTimeout(collapseTimer); collapseTimer = null; palette.dispose(); menu.destroy(); view.dispose(); layout?.dispose(); host.remove(); listeners.clear();
    document.removeEventListener('visibilitychange', visibility); chrome.runtime.onMessage.removeListener(incoming);
    document.removeEventListener('pointermove',trackPointer,true); document.removeEventListener('scroll',pageScroll,true); document.removeEventListener('wheel',pageScroll,true); clearTimeout(scrollTimer);
    document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', positionSearch);
    window.visualViewport?.removeEventListener('resize', positionSearch); window.visualViewport?.removeEventListener('scroll', positionSearch);
    delete globalThis.__lightDrawnRail;
  }
  globalThis.__lightDrawnRail = { show: () => visibility(), dispose: cleanup };
  visibility();
}
mount();
