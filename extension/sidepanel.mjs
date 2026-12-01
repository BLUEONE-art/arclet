import { WorkspaceSidebar } from './workspace-view.mjs';
import { chromeBridge } from './bridge.mjs';

let view, currentWindowId;
async function start() {
  currentWindowId = (await chrome.windows.getCurrent()).id;
  view = new WorkspaceSidebar(document.querySelector('#app'), chromeBridge(currentWindowId), {
    onClose: async () => {
      if (!chrome.sidePanel.close) {
        view.status.textContent = '请点击 Chrome 面板右上角的关闭按钮'; return;
      }
      view.dispose();
      try { await chrome.sidePanel.close({ windowId: currentWindowId }); }
      catch (error) { await view.show(); view.status.textContent = error.message; }
    },
  });
  if (document.visibilityState === 'visible') await view.show();
}
document.addEventListener('visibilitychange', () => {
  if (!view) return;
  if (document.visibilityState === 'hidden') view.dispose();
  else view.show();
});
chrome.runtime.onMessage.addListener(message => {
  if (message.type === 'panelClosed' && message.windowId === currentWindowId && document.visibilityState === 'hidden') view?.dispose();
});
window.addEventListener('pagehide', () => view?.dispose(), { once: true });
start().catch(error => { document.querySelector('#app').textContent = error.message; });
