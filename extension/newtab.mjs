import { CommandPalette } from './command-view.mjs';
import { chromeBridge } from './bridge.mjs';
const host = document.getElementById('search-host'), shadow = host.attachShadow({ mode: 'open' });
const bridge = chromeBridge();
const workspace = { commandOpen: false, hideSearch() {}, refresh: async () => {} };
const reopen = document.getElementById('reopen');
const palette = new CommandPalette(shadow, bridge, workspace, { newTab: true, onDismiss: () => { reopen.hidden = false; bridge.dismissSearchPage().catch(() => {}); } });
reopen.onclick = () => { reopen.hidden = true; palette.show(); palette.input.focus(); };
// Chrome intentionally focuses its omnibox on Cmd+T. No focus-polling, key
// interception or automatic close-on-creation workaround is used here.
let visible = true;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { visible = false; palette.dispose(); }
  else if (!visible) { visible = true; reopen.hidden = true; palette.show(); }
});
window.addEventListener('pagehide', () => palette.dispose(), { once: true });
palette.show();
