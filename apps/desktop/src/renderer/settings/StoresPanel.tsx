// "Toko & Gudang" on the PC, the phone's StoresScreen in a desktop layout: the business's stores, a
// new one added as a shop, a Gudang that also sells, or a Gudang that only keeps stock, and a store
// renamed, each in a dialog. Closing one is its own dialog (CloseStoreDialog.tsx), opened from the store's. The main owner's alone; the server makes every change.
import {
  staffAdminFailure,
  type BusinessStores,
  type StaffAdminFailure,
  type StoreName,
} from '@bolusi/core';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import {
  STORE_KINDS,
  storeAddLabel,
  storeCloseLabel,
  storeFailureText,
  storeKindHint,
  storeKindLabel,
  storeKindOf,
  storeNameProblem,
  storeNameProblemText,
  storesInOrder,
} from '@bolusi/device/models/staff/stores';
import { t } from '@bolusi/i18n';
import { useDoneNote, useOnChange, useToastScope } from '@bolusi/modules/screen-kit';
import { STORE_NAME_MAX, type StoreKind } from '@bolusi/schemas';
import {
  Banner,
  Button,
  ChoiceList,
  Chip,
  Dialog,
  Fact,
  SettingsPanel,
  Skeleton,
  StatePanel,
  TextField,
} from '@bolusi/ui-web';
import { Ban, CircleAlert, MapPin, Plus, WifiOff } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';

import { ClosedStoreDialog, CloseStoreDialog } from './CloseStoreDialog.js';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly offline: boolean }
  | { readonly kind: 'ready'; readonly business: BusinessStores };

/** Which dialog is open: a new store, or one store's name or closing. */
type Editing =
  { readonly kind: 'add' } | { readonly kind: 'rename' | 'close'; readonly store: StoreName };

export function StoresPanel({ controls }: { readonly controls: StaffControls }): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [editing, setEditing] = useState<Editing | null>(null);
  // A note from the last change goes once the owner opens the next one.
  useToastScope(editing === null ? null : editing.kind === 'add' ? 'add' : editing.store.id);
  const { note: notice, say: setNotice } = useDoneNote();
  const latest = useRef(controls);
  latest.current = controls;

  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', business: await latest.current.loadStores() });
    } catch (error: unknown) {
      setLoaded({ kind: 'error', offline: staffAdminFailure(error) === 'offline' });
    }
  }, []);
  useOnChange(() => void reload(), [reload]);

  const business = loaded.kind === 'ready' ? loaded.business : null;

  return (
    <SettingsPanel
      title={t('auth.stores.title')}
      actions={
        business === null ? undefined : (
          <Button
            label={t('auth.stores.add')}
            icon={Plus}
            variant="primary"
            onClick={() => {
              setNotice(null);
              setEditing({ kind: 'add' });
            }}
            data-testid="desktop.settings.stores.add"
          />
        )
      }
      testId="desktop.settings.stores"
    >
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      {loaded.kind === 'loading' ? (
        <div className="flex flex-col gap-2" aria-busy>
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-14" />
          ))}
        </div>
      ) : business === null ? (
        <StatePanel
          // No connection says so as the page opens, not as a fault.
          {...(loaded.kind === 'error' && loaded.offline
            ? {
                icon: WifiOff,
                tone: 'neutral' as const,
                title: t('auth.stores.offlineTitle'),
                hint: t('auth.pc.settings.staffOffline'),
              }
            : { icon: CircleAlert, tone: 'danger' as const, title: t('auth.stores.loadFailed') })}
          action={
            <Button
              label={t('core.action.retry')}
              variant="secondary"
              onClick={() => void reload()}
            />
          }
        />
      ) : (
        <ul
          aria-label={t('auth.stores.title')}
          className="overflow-hidden rounded-md border border-border bg-surface"
          data-testid="desktop.settings.stores.list"
        >
          {storesInOrder(business).map((store) => (
            <li key={store.id} className="border-b border-border last:border-b-0">
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setEditing({ kind: 'rename', store });
                }}
                className="flex w-full cursor-pointer items-center gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                data-testid={`desktop.settings.stores.open.${store.id}`}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="break-words text-body font-semibold text-text">
                    {store.name}
                  </span>
                  <span className="text-small text-text-muted">
                    {storeKindLabel(storeKindOf(store))}
                  </span>
                </span>
                {store.closed === true ? <Chip label={t('auth.stores.closed')} icon={Ban} /> : null}
                {store.id === business.homeStoreId ? (
                  <Chip label={t('auth.stores.here')} icon={MapPin} />
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {business === null || editing === null ? null : editing.kind !== 'add' &&
        (editing.kind === 'close' || editing.store.closed === true) ? (
        <StoreClosing
          store={editing.store}
          controls={controls.storeClosing}
          onClose={() => setEditing(null)}
          onDone={async (message) => {
            await reload();
            setEditing(null);
            setNotice(message);
          }}
        />
      ) : (
        <StoreDialog
          stores={business.stores}
          store={editing.kind === 'add' ? null : editing.store}
          onCloseStore={
            editing.kind === 'add'
              ? undefined
              : () => setEditing({ kind: 'close', store: editing.store })
          }
          onClose={() => {
            setEditing(null);
            // A store whose answer was lost was added all the same.
            void reload();
          }}
          onSave={async (name, kind) => {
            if (editing.kind === 'add') await latest.current.onAddStore(name, kind);
            else await latest.current.onRenameStore(editing.store.id, name);
            await reload();
            setEditing(null);
            setNotice(
              t(editing.kind === 'add' ? 'auth.stores.created' : 'auth.stores.saved', {
                store: name,
              }),
            );
          }}
        />
      )}
    </SettingsPanel>
  );
}

/** Closing an open store, or what a closed one still allows. */
function StoreClosing(props: React.ComponentProps<typeof CloseStoreDialog>): React.JSX.Element {
  return props.store.closed === true ? (
    <ClosedStoreDialog {...props} />
  ) : (
    <CloseStoreDialog {...props} />
  );
}

/** A new store (name and kind), or a store's new name (its kind shown, never changed). */
function StoreDialog({
  stores,
  store,
  onClose,
  onCloseStore,
  onSave,
}: {
  readonly stores: readonly StoreName[];
  /** The store being renamed; null adds one. */
  readonly store: StoreName | null;
  readonly onClose: () => void;
  /** "Tutup toko"; absent as a store is added. */
  readonly onCloseStore?: (() => void) | undefined;
  readonly onSave: (name: string, kind: StoreKind) => Promise<void>;
}): React.JSX.Element {
  const [name, setName] = useState(store?.name ?? '');
  const [kind, setKind] = useState<StoreKind>(store === null ? 'store' : storeKindOf(store));
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const problem = storeNameProblem(name, stores, store?.id ?? null);

  const save = (): void => {
    setAttempted(true);
    if (problem !== null || busy) return;
    setBusy(true);
    setFailure(null);
    onSave(name.trim(), kind).catch((error: unknown) => {
      setBusy(false);
      setFailure(staffAdminFailure(error));
    });
  };

  return (
    <Dialog
      open
      onRequestClose={() => {
        if (!busy) onClose();
      }}
      title={t(store === null ? 'auth.stores.addTitle' : 'auth.stores.renameTitle')}
      closeLabel={t('core.action.close')}
      size="md"
      testId="desktop.stores.edit"
      aside={
        onCloseStore === undefined ? undefined : (
          <Button
            label={storeCloseLabel(kind)}
            variant="dangerText"
            edge="start"
            onClick={onCloseStore}
            disabled={busy}
            data-testid="desktop.stores.edit.close"
          />
        )
      }
      banner={
        failure === null ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={storeFailureText(failure)}
          />
        )
      }
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} disabled={busy} />
          <Button
            label={store === null ? storeAddLabel(kind) : t('auth.stores.save')}
            variant="primary"
            onClick={save}
            busy={busy}
            data-testid="desktop.stores.edit.save"
          />
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <TextField
          label={t('auth.stores.name')}
          error={attempted && problem !== null ? storeNameProblemText(problem) : undefined}
          value={name}
          onChange={(event) => {
            setFailure(null);
            setName(event.target.value);
          }}
          maxLength={STORE_NAME_MAX + 10}
          autoComplete="off"
          disabled={busy}
          autoFocus
          data-testid="desktop.stores.edit.name"
        />
        {store === null ? (
          <div className="flex flex-col gap-2">
            {/* Name and rule on one line, so the dialog fits a 520 px window with Nama in view. */}
            <p className="flex flex-wrap items-baseline gap-x-2 text-small">
              <span className="font-semibold text-text">{t('auth.stores.kindTitle')}</span>
              <span className="text-text-muted">{t('auth.stores.kindFixed')}</span>
            </p>
            <ChoiceList
              options={STORE_KINDS.map((option) => ({
                value: option,
                label: storeKindLabel(option),
                detail: storeKindHint(option),
              }))}
              value={kind}
              onChange={(next) => {
                if (!busy) setKind(next);
              }}
              label={t('auth.stores.kindTitle')}
              testId="desktop.stores.edit.kind"
            />
            <p className="pt-2 text-small text-text-muted">{t('auth.stores.lead')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Fact label={t('auth.stores.kindTitle')} value={storeKindLabel(kind)} />
            <span className="text-small text-text-muted">{t('auth.stores.kindLocked')}</span>
          </div>
        )}
      </form>
    </Dialog>
  );
}
