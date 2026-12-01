// Uses Chrome's native panel host; no own window, webpage overlay or keep-alive.
export function setupSidePanel(chrome) {
  if (!chrome.sidePanel) return;
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.commands?.onCommand.addListener(command => {
    if (command !== 'open-directory-panel') return;
    chrome.windows.getLastFocused({ windowTypes: ['normal'] }).then(window =>
      chrome.sidePanel.open({ windowId: window.id })).catch(() => {});
  });
  chrome.sidePanel.onClosed?.addListener(({ windowId }) => {
    // Dispose hidden UI listeners if Chrome retains the host instead of unloading it.
    chrome.runtime.sendMessage({ type: 'panelClosed', windowId }).catch(() => {});
  });
}
