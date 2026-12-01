// Page-local reversible spacing. Event-driven and bounded; no heartbeat, page
// transform, or per-tab permanent observer while a page is hidden.
const marker = 'data-light-drawn-layout';
const read = (node, name) => ({ value: node.style.getPropertyValue(name), priority: node.style.getPropertyPriority(name) });
const same = (a, b) => a.value === b.value && a.priority === b.priority;
function restore(node, record) {
  const restoreProperty = name => {
    if (!same(read(node, name), record.applied[name])) return; // keep external edits
    const before = record.before[name];
    if (before.value) node.style.setProperty(name, before.value, before.priority); else node.style.removeProperty(name);
  };
  // Restore our transition exclusions first, then settle only owned properties.
  // Otherwise removing an old left override starts the site's CSS transition and
  // a synchronous rescan reads its intermediate position as the new baseline.
  if (record.applied?.transition) restoreProperty('transition');
  const transition = read(node, 'transition');
  const keys = Object.keys(record.applied || {}).filter(name => name !== 'transition');
  if (keys.length) node.style.setProperty('transition', `${getComputedStyle(node).transition}, ${keys.map(name => `${name} 0s`).join(', ')}`, 'important');
  for (const name of keys) restoreProperty(name);
  if (keys.length) { getComputedStyle(node).marginLeft; node.getBoundingClientRect(); }
  if (transition.value) node.style.setProperty('transition', transition.value, transition.priority); else node.style.removeProperty('transition');
  node.removeAttribute(marker);
}
export function restoreOrphanRailLayout() {
  // Extension reload invalidates its old context. These small DOM-local records
  // let the replacement restore only properties owned by that context.
  for (const node of document.querySelectorAll(`[${marker}]`)) {
    try { const record = JSON.parse(node.getAttribute(marker)); if (record.version === 1) restore(node, record); }
    catch { /* never interpret arbitrary page data */ }
  }
}
export function createRailLayout(host) {
  const root = document.documentElement, style = document.createElement('style');
  style.id = 'light-drawn-rail-spacing';
  const margin = parseFloat(getComputedStyle(root).marginLeft) || 0;
  const position = getComputedStyle(root).position === 'static' ? 'position:relative!important;' : '';
  const changed = new Map(), pending = new Map(); let frame, motion, transition, queuedResize, stopped = false, width = 56;
  // Establish the root as absolute-position containing block. Its reduced width
  // now applies to left:0/right:0 application panes, not just normal-flow body.
  style.textContent = `:root{--light-drawn-offset:56px;--light-drawn-size:56px;${position}min-height:100vh!important;margin-left:calc(${margin}px + var(--light-drawn-offset))!important;width:calc(100% - var(--light-drawn-size))!important;box-sizing:border-box!important;}
    body{max-width:100%!important;box-sizing:border-box!important;}`;
  root.append(style);
  const offsetRule = [...style.sheet.cssRules].find(rule => rule.selectorText === ':root');
  const captureName = 'light-rail-motion';
  const motionStyle = document.createElement('style'); motionStyle.id = 'light-drawn-motion';
  motionStyle.textContent = `
    html[data-light-rail-transition] body * { view-transition-name:none!important; }
    html[data-light-rail-transition] #light-drawn-sidebar { view-transition-name:${captureName}!important; }
    html[data-light-rail-transition]::view-transition,
    html[data-light-rail-transition]::view-transition-group(*),
    html[data-light-rail-transition]::view-transition-image-pair(*),
    html[data-light-rail-transition]::view-transition-old(*),
    html[data-light-rail-transition]::view-transition-new(*) { pointer-events:none!important; }
    html[data-light-rail-transition]::view-transition-group(*) { animation:none!important; }
    html[data-light-rail-transition]::view-transition-old(*), html[data-light-rail-transition]::view-transition-new(*) {
      mix-blend-mode:normal!important; animation:none!important;
    }
    html[data-light-rail-transition]::view-transition-old(root), html[data-light-rail-transition]::view-transition-new(root) {
      mix-blend-mode:plus-lighter!important;
    }
    html[data-light-rail-transition]::view-transition-old(root) {
      animation:light-page-old var(--light-motion-time) cubic-bezier(.22,1,.36,1) both!important;
    }
    html[data-light-rail-transition]::view-transition-new(root) {
      animation:light-page-new var(--light-motion-time) cubic-bezier(.22,1,.36,1) both!important;
    }
    html[data-light-rail-transition]::view-transition-group(${captureName}) { width:260px!important; height:100vh!important; }
    html[data-light-rail-transition]::view-transition-old(${captureName}), html[data-light-rail-transition]::view-transition-new(${captureName}) {
      width:260px!important; height:100vh!important; object-fit:none!important; object-position:top left!important;
      animation:light-rail-reveal var(--light-motion-time) cubic-bezier(.22,1,.36,1) both!important;
    }
    html[data-light-rail-transition="expand"]::view-transition-old(${captureName}),
    html[data-light-rail-transition="collapse"]::view-transition-new(${captureName}) { opacity:0!important; }
    @keyframes light-page-old { from {transform:none;opacity:1} to {transform:translateX(var(--light-motion-dx));opacity:0} }
    @keyframes light-page-new { from {transform:translateX(calc(-1 * var(--light-motion-dx)));opacity:0} to {transform:none;opacity:1} }
    @keyframes light-rail-reveal { from {clip-path:inset(0 var(--light-motion-clip-from) 0 0)} to {clip-path:inset(0 var(--light-motion-clip-to) 0 0)} }
  `;
  const owned = node => node === host || host.contains(node) || node === style || node === motionStyle;
  const containing = css => css.transform !== 'none' || css.translate !== 'none' || css.scale !== 'none' || css.rotate !== 'none' || css.filter !== 'none' || css.perspective !== 'none'
    || /paint|layout|strict|content/.test(css.contain) || /transform|filter|perspective/.test(css.willChange);
  function apply(node, values) {
    const record = { version: 1, before: {}, applied: {} };
    for (const [name, value] of Object.entries(values)) {
      const before = read(node, name);
      // Older unmarked bundles left an invalid owned expression after reload.
      record.before[name] = before.value.includes('var(--light-drawn-') ? { value:'', priority:'' } : before;
      node.style.setProperty(name, value, 'important'); record.applied[name] = read(node, name);
    }
    record.style = node.getAttribute('style') || '';
    changed.set(node, record); node.setAttribute(marker, JSON.stringify(record));
  }
  function adjust(node, force = false) {
    if (!(node instanceof Element) || !node.isConnected || owned(node) || node === root) return;
    const previous = changed.get(node);
    if (!force && previous && (node.getAttribute('style') || '') === previous.style) return;
    if (previous) { restore(node, previous); changed.delete(node); }
    const css = getComputedStyle(node), left = parseFloat(css.left);
    if (css.position !== 'fixed') return;
    // CSSOM getComputedStyle(left) can expose a resolved static position even
    // when both authored insets are auto. Such a fixed child follows its
    // shifted static ancestor already; adding another margin offsets it twice.
    const insets = node.computedStyleMap?.();
    if (String(insets?.get('left')) === 'auto' && String(insets?.get('right')) === 'auto') return;
    // Fixed ancestors alone do NOT establish a fixed containing block; nested
    // fixed controls still need one viewport offset, never an inherited double.
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (containing(getComputedStyle(parent))) return;
    }
    if (!Number.isFinite(left) || left < 0 || left >= 260) return;
    // Keep the site's left/transform untouched. A separate margin owns only the
    // rail displacement, so its left/width transitions cannot feed back into ours.
    const baseMargin = parseFloat(css.marginLeft) || 0;
    const values = { 'margin-left': `calc(${baseMargin}px + var(--light-drawn-offset))` };
    if (parseFloat(css.width) >= innerWidth - left - width - 1) {
      values.width = `calc(100% - ${left + baseMargin}px - var(--light-drawn-size))`; values['box-sizing'] = 'border-box';
    }
    const exclusions = Object.keys(values).map(name => `${name} 0s`).join(', ');
    values.transition = `${css.transition}, ${exclusions}`;
    apply(node, values);
  }
  function scan(node, force = false) {
    if (!node?.isConnected || owned(node)) return;
    adjust(node, force); let budget = 2500;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT, { acceptNode: child => owned(child) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    while (--budget >= 0) { const child = walker.nextNode(); if (!child) break; adjust(child, force); }
  }
  function queue(node, force = false) {
    if (!(node instanceof Element) || !node.isConnected || owned(node)) return;
    for (const [parent, prior] of pending) if (parent === node || parent.contains(node)) { pending.set(parent, prior || force); return; }
    for (const [child, prior] of pending) if (node.contains(child)) { force ||= prior; pending.delete(child); }
    pending.set(node, force);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = null; const batch = [...pending]; pending.clear();
      for (const [item, forced] of batch) scan(item, forced);
      for (const item of changed.keys()) if (!item.isConnected) changed.delete(item);
    });
  }
  function stopMotion() {
    if (motion) { motion.onfinish = null; motion.cancel(); motion = null; }
    host.style.setProperty('width','var(--light-drawn-offset,56px)','important');
  }
  function resize(next, { animate = true, render = () => {}, settled = () => {}, interrupt = false, capture = true } = {}) {
    if (stopped || ![56, 260].includes(next)) return;
    if (transition && !interrupt) { queuedResize = { next, animate, render, settled, capture }; return; }
    if (transition) {
      transition.skipTransition(); transition = null; queuedResize = null;
      root.removeAttribute('data-light-rail-transition'); motionStyle.remove();
      for (const key of ['--light-motion-time', '--light-motion-dx', '--light-motion-clip-from', '--light-motion-clip-to']) offsetRule.style.removeProperty(key);
    }
    const current = host.getBoundingClientRect().width;
    stopMotion();
    const commit = () => {
      width = next;
      offsetRule.style.setProperty('--light-drawn-offset', `${next}px`);
      offsetRule.style.setProperty('--light-drawn-size', `${next}px`);
    };
    const animated = animate && Math.abs(current-next) >= .5 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Animate browser-owned paint snapshots, not live app descendants. This
    // preserves website clipping, fixed containing blocks, and a single resize.
    // Visible password/video/top-layer and existing site transitions use fallback.
    // Live embedded documents have separate compositor/scroll lifecycles. Never
    // snapshot them with the parent page: Chromium can briefly blank their surface.
    const visibleSensitive = [...document.querySelectorAll('input[type="password"],video,iframe,dialog[open],:popover-open')].some(node => {
      const box = node.getBoundingClientRect(), css = getComputedStyle(node);
      return box.width > 0 && box.height > 0 && css.visibility !== 'hidden' && css.display !== 'none';
    });
    const canCapture = animated && capture && typeof document.startViewTransition === 'function'
      && !visibleSensitive
      && !document.getAnimations().some(item => item.effect?.pseudoElement?.startsWith('::view-transition'));
    if (canCapture) {
      root.append(motionStyle);
      root.setAttribute('data-light-rail-transition',next > current ? 'expand' : 'collapse');
      const variables = {
        '--light-motion-time':`${next > current ? 240 : 200}ms`,
        '--light-motion-dx':`${next-current}px`,
        '--light-motion-clip-from':`${260-current}px`,
        '--light-motion-clip-to':`${260-next}px`,
      };
      for (const [key,value] of Object.entries(variables)) offsetRule.style.setProperty(key,value);
      let committed = false;
      try {
        const active = document.startViewTransition(() => { if (stopped || transition !== active) return; render(); commit(); committed = true; });
        transition = active;
        active.ready.catch(() => {});
        active.finished.catch(() => {}).then(() => {
          if (transition !== active) return;
          transition = null; root.removeAttribute('data-light-rail-transition'); motionStyle.remove();
          for (const key of Object.keys(variables)) offsetRule.style.removeProperty(key);
          if (!committed && !stopped) { render(); commit(); }
          const pending = queuedResize; queuedResize = null;
          if (pending && !stopped && pending.next !== width) resize(pending.next,{animate:pending.animate,render:pending.render,settled:pending.settled,capture:pending.capture});
          else if (!stopped) settled();
        });
        return;
      } catch {
        transition = null; root.removeAttribute('data-light-rail-transition'); motionStyle.remove();
        for (const key of Object.keys(variables)) offsetRule.style.removeProperty(key);
      }
    }
    // Unsupported/sensitive surfaces retain safe discrete spacing with only
    // the sidebar itself animated, rather than risking document-wide capture.
    render();
    if (next === 260 || !animated) commit();
    if (!animated) { settled(); return; }
    host.style.setProperty('width',`${next}px`);
    const animation = host.animate([{width:`${current}px`},{width:`${next}px`}], {
      duration: next > current ? 230 : 190, easing:'cubic-bezier(.22,1,.36,1)',
    });
    motion = animation;
    animation.onfinish = () => {
      if (motion !== animation || stopped) return;
      motion = null;
      if (next === 56) commit();
      host.style.setProperty('width','var(--light-drawn-offset,56px)','important');
      settled();
    };
  }
  scan(document.body);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (owned(record.target)) continue;
      if (record.type === 'attributes') {
        const previous = changed.get(record.target);
        if (record.attributeName === 'style' && previous && (record.target.getAttribute('style') || '') === previous.style) continue;
        queue(record.target, true);
      } else {
        if (record.target instanceof Element && record.target.matches('style,head')) queue(document.body, true);
        for (const node of record.addedNodes) if (node instanceof Element && !owned(node)) {
          queue(node); if (node.matches('style,link[rel="stylesheet"]')) queue(document.body, true);
        }
        // Removing nodes should release the small owned-style map too.
        if (record.removedNodes.length) for (const node of changed.keys()) if (!node.isConnected) changed.delete(node);
      }
    }
  });
  observer.observe(root, { childList:true, subtree:true, attributes:true, attributeFilter:['style','class'] });
  const stylesheetLoaded = event => { if (event.target instanceof Element && event.target.matches('link[rel="stylesheet"]')) queue(document.body, true); };
  const resized = () => queue(document.body, true);
  document.addEventListener('load', stylesheetLoaded, true); window.addEventListener('resize', resized);
  return {
    resize,
    interruptCapture: () => { transition?.skipTransition(); },
    isAnimating: () => Boolean(transition || motion),
    dispose() {
      if (stopped) return; stopped = true; stopMotion();
      transition?.skipTransition(); transition = null; queuedResize = null;
      root.removeAttribute('data-light-rail-transition'); motionStyle.remove();
      observer.disconnect(); cancelAnimationFrame(frame); pending.clear(); style.remove();
      document.removeEventListener('load', stylesheetLoaded, true); window.removeEventListener('resize', resized);
      for (const [node, record] of changed) restore(node, record);
      changed.clear();
    },
  };
}
