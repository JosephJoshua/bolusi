// "Kas belum dibuka" on the counter PC: the ask over the payment that waits for it, then Buka kas.
// The payment stays as it was underneath and is saved once the drawer is counted.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import type { ReactNode } from 'react';

import { tm } from '../i18n.js';
import { OpenFirstGate } from '../open-first.js';
import { CountCashDialog } from './KasDialogs.js';

export function OpenFirstProvider({
  enabled,
  now,
  children,
}: {
  readonly enabled: boolean;
  readonly now: () => number;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <OpenFirstGate enabled={enabled} now={now}>
      {(ask) => (
        <>
          {children}
          {ask.step === 'ask' ? (
            <ConfirmDialog
              open
              title={tm('money.shift.ask.title')}
              message={tm('money.shift.ask.body')}
              confirmLabel={tm('money.shift.open')}
              cancelLabel={tm('money.shift.ask.skip')}
              closeLabel={t('core.action.close')}
              onConfirm={ask.count}
              onCancel={ask.go}
              onClose={ask.leave}
              testId="money.desk.openFirst"
            />
          ) : ask.step === 'count' ? (
            <CountCashDialog now={now} shift="open" onDone={ask.go} onClose={ask.leave} />
          ) : null}
        </>
      )}
    </OpenFirstGate>
  );
}
