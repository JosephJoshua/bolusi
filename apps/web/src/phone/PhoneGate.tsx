// Opening the core of this tab, and why it could not be.
import { useCore, type CoreView } from '@desktop/renderer/use-core.js';
import { t } from '@bolusi/i18n';
import { AppShell, ErrorState } from '@bolusi/ui';
import { BrandIntro } from '@mobile/src/bootstrap/BrandIntro.js';
import type { ScanPlatform } from '@mobile/src/media/ScanHost.js';
import { useState } from 'react';
import { View } from 'react-native';

import { PhoneWindow, type PhoneWindowProps } from './PhoneWindow.js';

const FILL = { flex: 1 } as const;

const TROUBLE = {
  failed: { title: 'auth.web.openFailed', hint: 'auth.web.openFailedHint' },
  otherTab: { title: 'auth.pc.otherTab', hint: 'auth.pc.otherTabHint' },
  noStorage: { title: 'auth.pc.noStorage', hint: 'auth.pc.noStorageHint' },
} as const;

/** Null while it opens. */
function opened(core: CoreView): keyof typeof TROUBLE | Omit<PhoneWindowProps, 'scanner'> | null {
  switch (core.mode) {
    case 'connecting':
      return null;
    case 'demo':
    case 'unavailable':
      return 'failed';
    case 'otherTab':
    case 'noStorage':
      return core.mode;
    case 'live': {
      const { client, state } = core;
      if (state === null || state.phase === 'booting') return null;
      if (state.phase === 'failed') return 'failed';
      return state.sync === null ? null : { client, state, sync: state.sync };
    }
  }
}

export function PhoneGate({
  scanner,
}: {
  readonly scanner: ScanPlatform | null;
}): React.JSX.Element {
  const core = opened(useCore());
  const [drawn, setDrawn] = useState(false);
  return (
    <View style={FILL}>
      {core === null ? null : (
        <View style={FILL} onLayout={() => setDrawn(true)}>
          {typeof core === 'string' ? (
            <AppShell title={'Bolusi'} syncChip={null} avatar={null}>
              <ErrorState
                title={t(TROUBLE[core].title)}
                hint={t(TROUBLE[core].hint)}
                retryLabel={t('auth.pc.reload')}
                onRetry={() => window.location.reload()}
                testID={`boot-${core}`}
              />
            </AppShell>
          ) : (
            <PhoneWindow {...core} scanner={scanner} />
          )}
        </View>
      )}
      <BrandIntro ready={core !== null && drawn} />
    </View>
  );
}
