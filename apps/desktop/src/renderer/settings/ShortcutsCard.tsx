// "Tombol pintas" on this computer's page: the keys that work, in one place, for whoever wants to
// be quicker. The screens show their own beside the button.
import { t } from '@bolusi/i18n';
import { Card, Kbd, Section } from '@bolusi/ui-web';

import { LOCK_KEYS } from '../lock-key.js';

type Shortcut = readonly [keys: readonly string[], does: string];

export function ShortcutsCard({
  inBrowser,
}: {
  /** A browser keeps Ctrl+L for its own address bar. */
  readonly inBrowser: boolean;
}): React.JSX.Element {
  const shortcuts: readonly Shortcut[] = [
    [['Ctrl+K'], t('auth.pc.shortcuts.everywhere')],
    [['/'], t('auth.pc.shortcuts.search')],
    [['F2'], t('auth.pc.shortcuts.create')],
    [['F2'], t('auth.pc.shortcuts.cash')],
    [['F3'], t('auth.pc.shortcuts.count')],
    [['Ctrl+Enter'], t('auth.pc.shortcuts.saveWork')],
    [['Ctrl+S'], t('auth.pc.shortcuts.saveSettings')],
    [['Esc'], t('auth.pc.shortcuts.close')],
    [['Alt+1', 'Alt+9'], t('auth.pc.shortcuts.places')],
    [['Ctrl+B'], t('auth.pc.shortcuts.sidebar')],
    ...(inBrowser ? [] : [[[LOCK_KEYS], t('auth.pc.lock')] as const]),
  ];
  return (
    <Card testId="desktop.settings.shortcuts">
      <Section title={t('auth.pc.shortcuts.title')} note={t('auth.pc.shortcuts.scan')}>
        <dl className="mt-1 flex max-w-md flex-col divide-y divide-border">
          {shortcuts.map(([keys, does]) => (
            <div key={does} className="flex items-center justify-between gap-4 py-2">
              <dt className="text-body text-text">{does}</dt>
              <dd className="flex shrink-0 items-center gap-1 text-small text-text-muted">
                {keys.map((key, index) => (
                  <span key={key} className="flex items-center gap-1">
                    {index === 0 ? null : <span aria-hidden>–</span>}
                    <Kbd>{key}</Kbd>
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    </Card>
  );
}
