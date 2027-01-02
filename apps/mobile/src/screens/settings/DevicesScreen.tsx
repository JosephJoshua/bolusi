/**
 * "Perangkat" (owner decision 2026-11-25): the store's phones and PCs with when each last synced, and
 * blocking a lost or stolen one. A blocked device erases all of its data the next time it reaches the
 * server, so the confirmation names its last sync: anything it did after that is lost.
 *
 * Devices of the other stores the person may see stand under their store. This phone can be taken
 * to another store: it is erased, and set up again there.
 *
 * ONLINE ONLY, like "Karyawan": the list is the server's, and a block is the server's revoke. This
 * phone is shown first and cannot block itself from here.
 */
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { DeviceControls } from '@bolusi/device/bootstrap/devices';
import {
  blockConsequence,
  devicesFailureMessage,
  type DeviceList,
  type DeviceRow,
  type WaitingRow,
  stillHereMessage,
} from '@bolusi/device/models/devices/model';
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  ButtonRow,
  ConfirmSheet,
  Icon,
  InlineAction,
  List,
  ListRow,
  TextButton,
  color,
  size,
  space,
  type,
  type ListState,
  Text,
} from '@bolusi/ui';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import type { SurfaceNav } from '../../navigation/surface.js';

export interface DevicesScreenProps {
  readonly load: DeviceControls['load'];
  readonly onBlock: DeviceControls['block'];
  /** Approve or refuse a browser someone asked for (the web app). */
  readonly onDecide: DeviceControls['decide'];
  /** Take this device to another store: how many changes were still unsent, or 0 once it left. */
  readonly onMove: DeviceControls['move'];
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly reason: StaffAdminFailure }
  | { readonly kind: 'ready'; readonly list: DeviceList };

type Item =
  | { readonly kind: 'waitingHeading' }
  | { readonly kind: 'waiting'; readonly row: WaitingRow }
  | { readonly kind: 'activeHeading' }
  | { readonly kind: 'device'; readonly row: DeviceRow }
  | { readonly kind: 'store'; readonly id: string; readonly name: string }
  | { readonly kind: 'blockedHeading' }
  | { readonly kind: 'alone' };

/**
 * Browsers waiting for approval first, then in use, a hint while this is the store's only device,
 * then the other stores' and the blocked ones.
 */
function itemsOf(list: DeviceList): readonly Item[] {
  const waiting = list.waiting.length > 0;
  // This store's devices are named apart only where others stand on the page too.
  const grouped = waiting || list.elsewhere.length > 0;
  return [
    ...(waiting ? [{ kind: 'waitingHeading' } as const] : []),
    ...list.waiting.map((row) => ({ kind: 'waiting', row }) as const),
    ...(grouped ? [{ kind: 'activeHeading' } as const] : []),
    ...list.active.map((row) => ({ kind: 'device', row }) as const),
    ...(list.active.every((row) => row.isThis) ? [{ kind: 'alone' } as const] : []),
    ...list.elsewhere.flatMap(({ storeId, storeName, rows }) => [
      { kind: 'store', id: storeId, name: storeName } as const,
      ...rows.map((row) => ({ kind: 'device', row }) as const),
    ]),
    ...(list.blocked.length === 0 ? [] : [{ kind: 'blockedHeading' } as const]),
    ...list.blocked.map((row) => ({ kind: 'device', row }) as const),
  ];
}

export function DevicesScreen({
  load,
  onBlock,
  onDecide,
  onMove,
  onClose,
  onRegisterSurfaceNav,
}: DevicesScreenProps): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [confirming, setConfirming] = useState<DeviceRow | null>(null);
  const [moving, setMoving] = useState(false);
  const [deciding, setDeciding] = useState<{
    readonly row: WaitingRow;
    readonly approve: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: 'info' | 'warning' | 'danger';
    readonly message: string;
  } | null>(null);
  const { note: done, say } = useDoneNote();
  const shown = notice ?? (done === null ? null : { tone: 'info' as const, message: done });

  const latestLoad = useLatestCallback(load);
  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', list: await latestLoad() });
    } catch (error) {
      setLoaded({ kind: 'error', reason: staffAdminFailure(error) });
    }
  }, [latestLoad]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const back = (): void => {
    if (busy) return;
    if (confirming !== null) setConfirming(null);
    else if (moving) setMoving(false);
    else if (deciding !== null) setDeciding(null);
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

  const block = (row: DeviceRow): void => {
    setConfirming(null);
    setBusy(true);
    setNotice(null);
    void onBlock(row.id).then(
      async () => {
        await reload();
        setBusy(false);
        say(t('auth.devices.blocked', { name: row.fullName }));
      },
      (error: unknown) => {
        const reason = staffAdminFailure(error);
        setBusy(false);
        setNotice({
          tone: reason === 'offline' ? 'warning' : 'danger',
          message: devicesFailureMessage(reason, 'block'),
        });
      },
    );
  };

  /** Once it left, the device erases itself and restarts into setup, so nothing is said then. */
  const move = (): void => {
    setMoving(false);
    setBusy(true);
    setNotice({ tone: 'info', message: t('auth.devices.moving') });
    void onMove().then(
      (left) => {
        const message = stillHereMessage(left);
        if (message === null) return;
        setBusy(false);
        setNotice({ tone: 'warning', message });
      },
      (error: unknown) => {
        const reason = staffAdminFailure(error);
        setBusy(false);
        setNotice({
          tone: reason === 'offline' ? 'warning' : 'danger',
          message: devicesFailureMessage(reason, 'move'),
        });
      },
    );
  };

  const decide = (row: WaitingRow, approve: boolean): void => {
    setDeciding(null);
    setBusy(true);
    setNotice(null);
    void onDecide(row.id, approve).then(
      async () => {
        await reload();
        setBusy(false);
        say(t(approve ? 'auth.devices.approved' : 'auth.devices.refused', { name: row.name }));
      },
      (error: unknown) => {
        const reason = staffAdminFailure(error);
        setBusy(false);
        setNotice({
          tone: reason === 'offline' ? 'warning' : 'danger',
          message: devicesFailureMessage(reason, 'decide'),
        });
      },
    );
  };

  const items = loaded.kind === 'ready' ? itemsOf(loaded.list) : [];
  const firstItem = items[0];
  const listState: ListState<Item> =
    loaded.kind === 'loading'
      ? { kind: 'loading' }
      : loaded.kind === 'error'
        ? {
            kind: 'error',
            error: {
              ...(loaded.reason === 'offline'
                ? {
                    title: t('auth.devices.offlineTitle'),
                    hint: t('auth.devices.offlineHint'),
                    offline: true,
                  }
                : { title: devicesFailureMessage(loaded.reason) }),
              retryLabel: t('core.action.retry'),
              onRetry: () => {
                setLoaded({ kind: 'loading' });
                void reload();
              },
            },
          }
        : { kind: 'ready', items };

  return (
    <AppShell
      title={t('auth.devices.title')}
      titleVariant="detail"
      onBack={back}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="devices-no-avatar" />}
      banner={
        shown === null ? undefined : (
          <Banner
            variant={shown.tone}
            message={shown.message}
            onDismiss={() => {
              setNotice(null);
              say(null);
            }}
            testID="devices-notice"
          />
        )
      }
      overlay={
        deciding !== null ? (
          <ConfirmSheet
            title={t(deciding.approve ? 'auth.devices.approveTitle' : 'auth.devices.refuseTitle', {
              name: deciding.row.name,
              person: deciding.row.userName,
            })}
            message={t(deciding.approve ? 'auth.devices.approveBody' : 'auth.devices.refuseBody', {
              name: deciding.row.name,
              person: deciding.row.userName,
            })}
            confirmLabel={t(deciding.approve ? 'auth.devices.approve' : 'auth.devices.refuse')}
            onConfirm={() => decide(deciding.row, deciding.approve)}
            cancelLabel={t('core.action.back')}
            onCancel={() => setDeciding(null)}
            tone={deciding.approve ? 'primary' : 'destructive'}
            testID="devices-decide"
          />
        ) : moving ? (
          <ConfirmSheet
            title={t('auth.devices.moveTitle')}
            message={t('auth.devices.moveBody')}
            confirmLabel={t('auth.devices.moveConfirm')}
            onConfirm={move}
            cancelLabel={t('core.action.back')}
            onCancel={() => setMoving(false)}
            tone="destructive"
            testID="devices-move-confirm"
          />
        ) : confirming === null ? undefined : (
          <ConfirmSheet
            title={t('auth.devices.blockTitle', { name: confirming.fullName })}
            message={blockConsequence(confirming)}
            confirmLabel={t('auth.devices.blockConfirm')}
            onConfirm={() => block(confirming)}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirming(null)}
            tone="destructive"
            testID="devices-confirm"
          />
        )
      }
      testID="devices-screen"
    >
      <View style={styles.list}>
        <List
          state={listState}
          keyExtractor={(item) =>
            item.kind === 'device' || item.kind === 'waiting'
              ? item.row.id
              : item.kind === 'store'
                ? item.id
                : item.kind
          }
          renderRow={(item) =>
            item.kind === 'waitingHeading' || item.kind === 'activeHeading' ? (
              <Text
                style={[styles.heading, item === firstItem ? styles.first : null]}
                accessibilityRole="header"
                testID={`devices-${item.kind}`}
              >
                {t(
                  item.kind === 'waitingHeading'
                    ? 'auth.devices.waitingSection'
                    : 'auth.devices.activeSection',
                )}
              </Text>
            ) : item.kind === 'waiting' ? (
              <ListRow
                leading={<Icon name="clock" size={size.iconInline} color={color.warning} />}
                primaryText={item.row.name}
                emphasis
                secondaryText={item.row.detail}
                below={
                  <View style={styles.decide}>
                    <ButtonRow>
                      <Button
                        label={t('auth.devices.refuse')}
                        variant="secondary"
                        size="compact"
                        disabled={busy}
                        onPress={() => {
                          setNotice(null);
                          setDeciding({ row: item.row, approve: false });
                        }}
                        accessibilityLabel={t('auth.devices.refuseLabel', { name: item.row.name })}
                        testID={`devices-refuse-${item.row.id}`}
                      />
                      <Button
                        label={t('auth.devices.approve')}
                        variant="secondary"
                        size="compact"
                        disabled={busy}
                        onPress={() => {
                          setNotice(null);
                          setDeciding({ row: item.row, approve: true });
                        }}
                        accessibilityLabel={t('auth.devices.approveLabel', { name: item.row.name })}
                        testID={`devices-approve-${item.row.id}`}
                      />
                    </ButtonRow>
                  </View>
                }
                testID={`devices-request-${item.row.id}`}
              />
            ) : item.kind === 'store' ? (
              <Text
                style={styles.heading}
                accessibilityRole="header"
                testID={`devices-store-${item.id}`}
              >
                {item.name}
              </Text>
            ) : item.kind === 'blockedHeading' ? (
              <Text style={styles.heading} accessibilityRole="header" testID="devices-blocked">
                {t('auth.devices.blockedSection')}
              </Text>
            ) : item.kind === 'alone' ? (
              <View style={styles.alone} testID="devices-alone">
                <Text style={styles.aloneTitle}>{t('auth.devices.empty')}</Text>
              </View>
            ) : (
              <ListRow
                leading={
                  <Icon
                    // A phone or a PC: its record does not say which.
                    name={item.row.blocked ? 'lock' : 'devices'}
                    size={size.iconInline}
                    color={color.textMuted}
                  />
                }
                primaryText={item.row.name}
                emphasis
                // Whose it is, with the action beside that short line, then when it last synced: the
                // name and the time keep the row's width.
                below={
                  <View style={styles.facts}>
                    <InlineAction
                      action={
                        item.row.mayMove ? (
                          <TextButton
                            label={t('auth.devices.move')}
                            disabled={busy}
                            onPress={() => {
                              setNotice(null);
                              setMoving(true);
                            }}
                            accessibilityLabel={t('auth.devices.moveLabel')}
                            testID="devices-move"
                          />
                        ) : item.row.isThis || item.row.blocked ? null : (
                          <TextButton
                            label={t('auth.devices.block')}
                            tone="danger"
                            disabled={busy}
                            onPress={() => {
                              setNotice(null);
                              setConfirming(item.row);
                            }}
                            accessibilityLabel={t('auth.devices.blockLabel', {
                              name: item.row.fullName,
                            })}
                            testID={`devices-block-${item.row.id}`}
                          />
                        )
                      }
                    >
                      <Text style={styles.when}>{item.row.whose}</Text>
                    </InlineAction>
                    {item.row.when === null ? null : (
                      <Text style={styles.when}>{item.row.when}</Text>
                    )}
                  </View>
                }
                testID={`devices-row-${item.row.id}`}
              />
            )
          }
          testID="devices-list"
        />
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, marginHorizontal: -space.lg },
  // What opens the page stands close under its header.
  first: { paddingTop: space.xs },
  heading: {
    ...type.bodyBold,
    color: color.text,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.xs,
  },
  alone: { paddingHorizontal: space.lg, paddingVertical: space.lg, gap: space.xs },
  aloneTitle: { ...type.bodyBold, color: color.text },
  facts: { flex: 1 },
  when: { ...type.bodySm, color: color.textMuted },
  decide: { marginTop: space.sm },
});
