// The store switch on the PC (a store visit, owner decision 2026-12-09): the store's name in the title
// bar opens the other stores this person may open, and while one is open a banner over the page says
// so with the way back. The rules live in screen-kit `useStoreSwitch`, as on the phone.
import { t } from '@bolusi/i18n';
import type { StoreSwitch } from '@bolusi/modules/screen-kit';
import { Banner, Button, Menu, OverflowText } from '@bolusi/ui-web';
import { Check, ChevronDown, Store } from 'lucide-react';

import { BAR_CONTROL } from './TitleBar.js';

/** The title bar's store name, which opens the stores to switch to. */
export function StoreMenu({ stores }: { readonly stores: StoreSwitch }): React.JSX.Element {
  const list = stores.list.status === 'ready' ? stores.list.stores : [stores.current];
  return (
    <Menu
      align="start"
      header={
        <span className="block max-w-72 text-small font-normal text-text-muted">
          {t('core.stores.visitHint')}
        </span>
      }
      items={list.map((store) => ({
        key: store.id,
        label: store.name,
        detail:
          store.id === stores.home.id
            ? t('core.stores.here')
            : store.closed === true
              ? t('core.stores.closed')
              : undefined,
        icon: store.id === stores.current.id ? Check : Store,
        disabled: stores.opening !== null,
        onSelect: () => stores.choose(store),
      }))}
      trigger={
        <button
          type="button"
          aria-label={`${t('core.stores.switch')}: ${stores.current.name}`}
          data-testid="desktop.stores"
          className={`${BAR_CONTROL} min-w-0 text-body [-webkit-app-region:no-drag]`}
        >
          <OverflowText text={stores.current.name} />
          <ChevronDown size={14} aria-hidden className="shrink-0" />
        </button>
      }
    />
  );
}

/** Over the page: another store open, being opened, or one that did not open. */
export function StoreBanner({
  stores,
}: {
  readonly stores: StoreSwitch;
}): React.JSX.Element | null {
  const banner =
    stores.problem !== null ? (
      <Banner
        tone={stores.problem === 'offline' ? 'warning' : 'danger'}
        message={t(stores.problem === 'offline' ? 'core.stores.offline' : 'core.stores.failed')}
        onDismiss={stores.dismiss}
        dismissLabel={t('core.action.close')}
      />
    ) : stores.opening !== null ? (
      <Banner tone="info" icon={Store} message={t('core.stores.opening')} />
    ) : stores.visiting ? (
      <Banner
        tone="info"
        icon={Store}
        message={t(
          stores.current.closed === true ? 'core.stores.visitingClosed' : 'core.stores.visiting',
          { store: stores.current.name },
        )}
        action={
          <Button
            label={t('core.stores.back')}
            variant="secondary"
            size="sm"
            onClick={stores.leave}
            data-testid="desktop.stores.back"
          />
        }
      />
    ) : null;
  if (banner === null) return null;
  return (
    <div className="px-6 pt-4" data-testid="desktop.stores.banner">
      {banner}
    </div>
  );
}
