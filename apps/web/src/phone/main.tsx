// The back office on a phone: the phone app's own screens over the core of this tab, as the PC's
// window is on a computer (`src/app/main.ts` picks one).
import { initI18n } from '@bolusi/i18n';
import { ToastProvider } from '@bolusi/modules/screen-kit';
import { ViewportProvider } from '@bolusi/ui';
import { registerModuleCatalogs } from '@mobile/src/bootstrap/module-catalogs.js';
import { ToastHost } from '@mobile/src/shell/ToastHost.js';
import { createRoot } from 'react-dom/client';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { installBrowserBack } from './back.js';
import { browserScanner } from './camera.js';
import { PhoneGate } from './PhoneGate.js';
import { fitPage } from './page-fit.js';
import './page.css';

initI18n({ locale: 'id' });
registerModuleCatalogs();
fitPage();
installBrowserBack();

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root');
const scanner = await browserScanner();
createRoot(root).render(
  <SafeAreaProvider style={{ flex: 1 }}>
    {/* Sized to the page as the keyboard leaves it, not to the screen. */}
    <ViewportProvider deferUntilMeasured style={{ flex: 1 }}>
      <ToastProvider>
        <ToastHost>
          <PhoneGate scanner={scanner} />
        </ToastHost>
      </ToastProvider>
    </ViewportProvider>
  </SafeAreaProvider>,
);
