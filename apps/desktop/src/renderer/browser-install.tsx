// "Pasang Bolusi" in Pengaturan > Browser ini: the web app opened from the screen like any app. The PC
// app has no bridge for it, so none of this shows there.
import { t } from '@bolusi/i18n';
import { Button, Section } from '@bolusi/ui-web';
import { useMemo, useSyncExternalStore } from 'react';

import type { BrowserInstallBridge, BrowserInstallStatus } from '../main/bridge.js';

const NOTHING = (): (() => void) => () => undefined;

export interface BrowserInstall {
  readonly status: BrowserInstallStatus;
  readonly install: () => void;
}

export function useBrowserInstall(): BrowserInstall {
  const bridge = (window as { bolusi?: { browserInstall?: BrowserInstallBridge } }).bolusi
    ?.browserInstall;
  const status = useSyncExternalStore(
    bridge?.subscribe ?? NOTHING,
    () => bridge?.status() ?? 'none',
  );
  return useMemo(() => ({ status, install: () => bridge?.install() }), [status, bridge]);
}

export function BrowserInstallSettings({
  install,
}: {
  readonly install: BrowserInstall;
}): React.JSX.Element {
  return (
    <Section
      title={t('auth.web.install.title')}
      testId="desktop.settings.install"
      action={
        install.status === 'ready' ? (
          <Button
            label={t('auth.web.install.action')}
            variant="secondary"
            size="sm"
            onClick={install.install}
            data-testid="desktop.settings.install.action"
          />
        ) : undefined
      }
    >
      <p className="-mt-2 text-small text-text-muted">
        {t(install.status === 'ready' ? 'auth.web.install.body' : 'auth.web.install.byHand')}
      </p>
    </Section>
  );
}
