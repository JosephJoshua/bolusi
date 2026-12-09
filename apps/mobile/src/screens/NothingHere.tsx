/**
 * The home for someone this store offers no place to: at a Gudang, where there is no Servisan, a
 * person without Barang, Kas or Perlu dicek. The header still opens the account menu and sync.
 */
import { t } from '@bolusi/i18n';
import { AppShell, EmptyState } from '@bolusi/ui';
import type { ReactNode } from 'react';

export function NothingHere({
  storeName,
  syncChip,
  avatar,
}: {
  readonly storeName: string;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
}): React.JSX.Element {
  return (
    <AppShell
      title={storeName}
      titleVariant="root"
      syncChip={syncChip}
      avatar={avatar}
      testID="shell-nothing"
    >
      <EmptyState title={t('core.nav.nothingHere')} hint={t('core.nav.nothingHereHint')} />
    </AppShell>
  );
}
