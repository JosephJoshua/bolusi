// The back office in a browser tab: the PC app's window, or on a phone the phone app's screens, over
// the shared offline core in a worker of this tab instead of Electron's core process. The bridge
// goes in before the window code loads.
import { installWebBridge } from './bridge.js';
import { onPhone } from './on-phone.js';

installWebBridge();
await (onPhone() ? import('../phone/main.js') : import('@desktop/renderer/main.js'));
