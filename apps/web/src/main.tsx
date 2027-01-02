import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/customer-page';
import { applyTheme } from '@bolusi/ui-web';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import './styles.css';

// Customers in the stores' towns read Indonesian; the staff screens that join later pick per user.
initI18n({ locale: 'id' });
// These pages are only read in Indonesian, so the English words are not sent over mobile data.
registerRepairCatalog({ id: idRepairCatalog, en: idRepairCatalog });
applyTheme();

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    <App path={window.location.pathname} />
  </StrictMode>,
);
