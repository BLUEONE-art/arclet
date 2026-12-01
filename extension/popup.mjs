import { SearchPopup } from './search-view.mjs';
import { chromeBridge } from './bridge.mjs';
const popup = new SearchPopup(document.querySelector('#app'), chromeBridge(), { onOpen: () => window.close() });
popup.show();
window.addEventListener('pagehide', () => popup.dispose(), { once: true });
import { addNativeControl } from './native-ui.mjs';
if (navigator.platform.includes('Mac')) addNativeControl(document.querySelector('#app'));
