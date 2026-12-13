// The back office in a browser tab: the PC app's own window code, with its offline core in a worker
// of this tab instead of Electron's core process. The bridge goes in before the window code loads.
import { installWebBridge } from './bridge.js';

installWebBridge();
await import('@desktop/renderer/main.js');
