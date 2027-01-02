// "Toko & Gudang" (the main owner's, from Settings): every store of the business, a new one added as
// a shop, a Gudang that also sells, or a Gudang that only keeps stock, and a store renamed. Online
// only, like the role editor: the server makes each change, then this phone's directory catches up.
// Closing one is its own page (CloseStorePage.tsx), opened from the store's.
import {
  staffAdminFailure,
  type BusinessStores,
  type StaffAdminFailure,
  type StoreName,
} from '@bolusi/core';
import {
  STORE_KINDS,
  storeAddLabel,
  storeCloseLabel,
  storeFailureText,
  storeKindHint,
  storeKindLabel,
  storeKindOf,
  storeLine,
  storeNameProblem,
  storeNameProblemText,
  storesInOrder,
} from '@bolusi/device/models/staff/stores';
import type { StoreClosingControls } from '@bolusi/device/bootstrap/staff';
import { t } from '@bolusi/i18n';
import { useDoneNote, useToastScope } from '@bolusi/modules/screen-kit';
import type { StoreKind } from '@bolusi/schemas';
import {
  Banner,
  Button,
  List,
  ListRow,
  Rows,
  Text,
  TextButton,
  TextInput,
  color,
  space,
  type,
  type ListState,
} from '@bolusi/ui';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import type { SurfaceNav } from '../../navigation/surface.js';
import { ClosedStorePage, CloseStorePage } from './CloseStorePage.js';
import { StaffShell } from './StaffPages.js';

export interface StoresScreenProps {
  /** The business's stores as this phone last heard them from the server. */
  readonly load: () => Promise<BusinessStores>;
  /** Each resolves once the server took the change and this phone caught up; each REJECTS with a
   *  `StaffAdminError`. */
  readonly onAdd: (name: string, kind: StoreKind) => Promise<{ readonly storeId: string }>;
  readonly onRename: (storeId: string, name: string) => Promise<void>;
  /** "Tutup toko": what is left there, closing it, and opening it again. */
  readonly closing: StoreClosingControls;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly offline: boolean }
  | { readonly kind: 'ready'; readonly business: BusinessStores };

type Step =
  | { readonly kind: 'list' }
  | { readonly kind: 'add' }
  | { readonly kind: 'rename' | 'close'; readonly storeId: string };

export function StoresScreen({
  load,
  onAdd,
  onRename,
  closing,
  onClose,
  onRegisterSurfaceNav,
}: StoresScreenProps): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [step, setStep] = useState<Step>({ kind: 'list' });
  // A note from the last change goes once the owner opens the next one.
  useToastScope(step.kind === 'list' ? null : step.kind === 'add' ? 'add' : step.storeId);
  const { note: notice, say: setNotice } = useDoneNote();

  const latestLoad = useLatestCallback(load);
  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', business: await latestLoad() });
    } catch (error) {
      setLoaded({ kind: 'error', offline: staffAdminFailure(error) === 'offline' });
    }
  }, [latestLoad]);
  useEffect(() => {
    void reload();
  }, [reload]);

  // A step's own back wins; the list's back leaves.
  const [stepBack, setStepBack] = useState<(() => void) | null>(null);
  const back = (): void => {
    if (stepBack !== null) stepBack();
    else onClose();
  };
  const latestBack = useLatestCallback(back);
  useEffect(() => {
    if (onRegisterSurfaceNav === undefined) return undefined;
    onRegisterSurfaceNav({
      handleBack: () => {
        latestBack();
        return true;
      },
      requestLeave: (proceed) => proceed(),
    });
    return () => onRegisterSurfaceNav(null);
  }, [onRegisterSurfaceNav, latestBack]);

  const business = loaded.kind === 'ready' ? loaded.business : null;
  const toList = (message: string | null): void => {
    setStepBack(null);
    setNotice(message);
    setStep({ kind: 'list' });
  };

  if (business !== null && step.kind === 'add') {
    return (
      <StoreForm
        stores={business.stores}
        store={null}
        onRegisterBack={setStepBack}
        onLeave={() => {
          toList(null);
          // A store whose answer was lost was added all the same.
          void reload();
        }}
        onSave={async (name, kind) => {
          await onAdd(name, kind);
          await reload();
          toList(t('auth.stores.created', { store: name }));
        }}
      />
    );
  }
  const renaming =
    step.kind === 'rename' || step.kind === 'close'
      ? business?.stores.find((store) => store.id === step.storeId)
      : undefined;
  if (renaming !== undefined && (step.kind === 'close' || renaming.closed === true)) {
    const StorePage = renaming.closed === true ? ClosedStorePage : CloseStorePage;
    return (
      <StorePage
        store={renaming}
        controls={closing}
        onRegisterBack={setStepBack}
        onLeave={() => {
          if (renaming.closed === true) toList(null);
          else setStep({ kind: 'rename', storeId: renaming.id });
        }}
        onDone={async (message) => {
          await reload();
          toList(message);
        }}
      />
    );
  }
  if (business !== null && renaming !== undefined) {
    return (
      <StoreForm
        stores={business.stores}
        store={renaming}
        onRegisterBack={setStepBack}
        onLeave={() => toList(null)}
        onCloseStore={() => setStep({ kind: 'close', storeId: renaming.id })}
        onSave={async (name) => {
          await onRename(renaming.id, name);
          await reload();
          toList(t('auth.stores.saved', { store: name }));
        }}
      />
    );
  }

  const listState: ListState<StoreName> =
    loaded.kind === 'loading'
      ? { kind: 'loading' }
      : loaded.kind === 'error'
        ? {
            kind: 'error',
            error: {
              // No connection says so as the screen opens, not as a fault to report.
              ...(loaded.kind === 'error' && loaded.offline
                ? {
                    title: t('auth.stores.offlineTitle'),
                    hint: t('auth.stores.offlineHint'),
                    offline: true,
                  }
                : {
                    title: t('auth.stores.loadFailed'),
                    errorCode: 'UNEXPECTED',
                    detailsLabel: t('core.status.supportDetails'),
                  }),
              retryLabel: t('core.action.retry'),
              onRetry: () => void reload(),
            },
          }
        : { kind: 'ready', items: storesInOrder(loaded.business) };

  return (
    <StaffShell
      title={t('auth.stores.title')}
      onBack={back}
      banner={
        notice === null ? undefined : (
          <Banner
            variant="info"
            message={notice}
            onDismiss={() => setNotice(null)}
            testID="stores-notice"
          />
        )
      }
      bottomAction={
        business === null ? undefined : (
          <Button
            label={t('auth.stores.add')}
            onPress={() => {
              setNotice(null);
              setStep({ kind: 'add' });
            }}
            testID="stores-add"
          />
        )
      }
    >
      <View style={styles.list}>
        <List
          state={listState}
          keyExtractor={(store) => store.id}
          renderRow={(store) => (
            <ListRow
              primaryText={store.name}
              secondaryText={storeLine(store, business?.homeStoreId ?? null)}
              onPress={() => {
                setNotice(null);
                setStep({ kind: 'rename', storeId: store.id });
              }}
              testID={`stores-store-${store.id}`}
            />
          )}
          testID="stores-list"
        />
      </View>
    </StaffShell>
  );
}

/** A new store (name and kind), or a store's new name (its kind shown, never changed). */
function StoreForm({
  stores,
  store,
  onRegisterBack,
  onLeave,
  onCloseStore,
  onSave,
}: {
  readonly stores: readonly StoreName[];
  /** The store being renamed; null adds one. */
  readonly store: StoreName | null;
  readonly onRegisterBack: (back: (() => void) | null) => void;
  readonly onLeave: () => void;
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

  const leave = useLatestCallback(() => {
    if (!busy) onLeave();
  });
  useEffect(() => {
    onRegisterBack(() => leave);
    return () => onRegisterBack(null);
  }, [onRegisterBack, leave]);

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
    <StaffShell
      scrollable
      title={t(store === null ? 'auth.stores.addTitle' : 'auth.stores.renameTitle')}
      onBack={leave}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={storeFailureText(failure)}
            testID="stores-failure"
          />
        )
      }
      bottomAction={
        <Button
          label={store === null ? storeAddLabel(kind) : t('auth.stores.save')}
          onPress={save}
          busy={busy}
          testID="stores-save"
        />
      }
    >
      <View style={styles.form}>
        <TextInput
          label={t('auth.stores.name')}
          value={name}
          onChangeText={(next) => {
            if (busy) return;
            setFailure(null);
            setName(next);
          }}
          autoCapitalize="words"
          autoCorrect={false}
          errorMessage={attempted && problem !== null ? storeNameProblemText(problem) : undefined}
          disabled={busy}
          testID="stores-name"
        />
        <View>
          <Text style={styles.label}>{t('auth.stores.kindTitle')}</Text>
          {store === null ? (
            <>
              <Text style={styles.hint}>{t('auth.stores.kindFixed')}</Text>
              <Rows style={styles.rows}>
                {STORE_KINDS.map((option) => (
                  <ListRow
                    key={option}
                    primaryText={storeKindLabel(option)}
                    secondaryText={storeKindHint(option)}
                    selected={kind === option}
                    onPress={() => {
                      if (!busy) setKind(option);
                    }}
                    testID={`stores-kind-${option}`}
                  />
                ))}
              </Rows>
              <Text style={styles.next}>{t('auth.stores.lead')}</Text>
            </>
          ) : (
            <>
              <Text style={styles.value}>{storeKindLabel(kind)}</Text>
              <Text style={styles.hint}>{t('auth.stores.kindLocked')}</Text>
            </>
          )}
        </View>
        {onCloseStore === undefined || store === null ? null : (
          <View style={styles.close}>
            <TextButton
              label={storeCloseLabel(kind)}
              tone="danger"
              disabled={busy}
              onPress={onCloseStore}
              testID="stores-close"
            />
            <Text style={styles.closeHint}>{t('auth.stores.closing.openHint')}</Text>
          </View>
        )}
      </View>
    </StaffShell>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, marginHorizontal: -space.lg },
  form: { paddingTop: space.md, gap: space.xl },
  label: { ...type.bodyBold, color: color.text },
  value: { ...type.body, color: color.text, marginTop: space.xs },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  rows: { marginHorizontal: -space.lg, marginTop: space.sm },
  close: { alignItems: 'center', gap: space.xs },
  closeHint: { ...type.bodySm, color: color.textMuted, textAlign: 'center' },
  next: { ...type.bodySm, color: color.textMuted, marginTop: space.lg },
});
