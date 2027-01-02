// "Tutup toko" on the phone (the main owner's, from the store's own page): what is still at the
// store and what to do about each, and closing it once nothing is. A store never used is taken away
// instead, and one that has closed opens again from its page.
import { staffAdminFailure, type StaffAdminFailure, type StoreName } from '@bolusi/core';
import type { StoreClosingControls } from '@bolusi/device/bootstrap/staff';
import {
  closingFailureText,
  closingMeans,
  closingSteps,
} from '@bolusi/device/models/staff/store-closing';
import { t } from '@bolusi/i18n';
import type { StoreClosingRes } from '@bolusi/schemas';
import {
  Banner,
  Button,
  ListRow,
  LoadingState,
  Rows,
  Text,
  color,
  radius,
  space,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import { StaffShell } from './StaffPages.js';

export interface StorePageProps {
  readonly store: StoreName;
  readonly controls: StoreClosingControls;
  readonly onRegisterBack: (back: (() => void) | null) => void;
  readonly onLeave: () => void;
  /** It closed, was taken away, or opened again: the list says so. */
  readonly onDone: (message: string) => Promise<void>;
}

export function CloseStorePage({
  store,
  controls,
  onRegisterBack,
  onLeave,
  onDone,
}: StorePageProps): React.JSX.Element {
  const [left, setLeft] = useState<StoreClosingRes | null>(null);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  // Something came in between the check and the press.
  const [late, setLate] = useState(false);

  const read = useLatestCallback(() => controls.read(store.id));
  const check = useCallback((): void => {
    setBusy(true);
    setFailure(null);
    setLate(false);
    void read()
      .then(setLeft, (error: unknown) => setFailure(staffAdminFailure(error)))
      .finally(() => setBusy(false));
  }, [read]);
  useEffect(check, [check]);

  const leave = useLatestCallback(() => {
    if (!busy || left === null) onLeave();
  });
  useEffect(() => {
    onRegisterBack(() => leave);
    return () => onRegisterBack(null);
  }, [onRegisterBack, leave]);

  const steps = left === null ? [] : closingSteps(left);
  const remove = left?.neverUsed === true && steps.length === 0;
  const close = (): void => {
    setBusy(true);
    setFailure(null);
    controls
      .close(store.id, remove)
      .then(async (answer) => {
        if (answer.done) {
          await onDone(
            t(remove ? 'auth.stores.closing.removed' : 'auth.stores.closing.done', {
              store: store.name,
            }),
          );
          return;
        }
        setLeft(answer.left);
        setLate(true);
        setBusy(false);
      })
      .catch((error: unknown) => {
        setBusy(false);
        setFailure(staffAdminFailure(error));
      });
  };

  return (
    <StaffShell
      scrollable
      title={t(remove ? 'auth.stores.closing.removeTitle' : 'auth.stores.closing.title', {
        store: store.name,
      })}
      onBack={leave}
      banner={
        failure !== null ? (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={closingFailureText(failure)}
            testID="stores-close-failure"
          />
        ) : late ? (
          <Banner
            variant="warning"
            message={t('auth.stores.closing.left')}
            testID="stores-close-late"
          />
        ) : undefined
      }
      bottomAction={
        left === null || steps.length > 0 ? (
          <Button
            label={t('auth.stores.closing.again')}
            variant="secondary"
            onPress={check}
            busy={busy}
            testID="stores-close-again"
          />
        ) : (
          <Button
            label={t(remove ? 'auth.stores.closing.removeConfirm' : 'auth.stores.closing.confirm')}
            variant="destructive"
            onPress={close}
            busy={busy}
            testID="stores-close-confirm"
          />
        )
      }
    >
      {left === null ? (
        busy ? (
          <LoadingState variant="spinner" />
        ) : null
      ) : steps.length > 0 ? (
        <View testID="stores-close-steps">
          <Text style={styles.lead}>{t('auth.stores.closing.first')}</Text>
          <Rows style={styles.rows}>
            {steps.map((step, at) => (
              <ListRow
                key={step.key}
                leading={
                  steps.length === 1 ? undefined : (
                    <View style={styles.number}>
                      <Text style={styles.numberText}>{at + 1}</Text>
                    </View>
                  )
                }
                primaryText={step.title}
                secondaryText={step.hint}
                testID={`stores-close-${step.key}`}
              />
            ))}
          </Rows>
        </View>
      ) : remove ? (
        <Text style={styles.lead}>{t('auth.stores.closing.removeBody')}</Text>
      ) : (
        <View style={styles.means} testID="stores-close-ready">
          <Text style={styles.ready}>{t('auth.stores.closing.ready')}</Text>
          {closingMeans().map((line) => (
            <Text key={line} style={styles.mean}>
              {line}
            </Text>
          ))}
        </View>
      )}
    </StaffShell>
  );
}

/** A store that has closed: how its bon and bills are still paid, and opening it again. */
export function ClosedStorePage({
  store,
  controls,
  onRegisterBack,
  onLeave,
  onDone,
}: StorePageProps): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const leave = useLatestCallback(() => {
    if (!busy) onLeave();
  });
  useEffect(() => {
    onRegisterBack(() => leave);
    return () => onRegisterBack(null);
  }, [onRegisterBack, leave]);
  const reopen = (): void => {
    setBusy(true);
    setFailure(null);
    controls
      .reopen(store.id)
      .then(() => onDone(t('auth.stores.closing.reopened', { store: store.name })))
      .catch((error: unknown) => {
        setBusy(false);
        setFailure(staffAdminFailure(error));
      });
  };
  return (
    <StaffShell
      scrollable
      title={store.name}
      onBack={leave}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={closingFailureText(failure)}
            testID="stores-reopen-failure"
          />
        )
      }
      bottomAction={
        <Button
          label={t('auth.stores.closing.reopen')}
          onPress={reopen}
          busy={busy}
          variant="secondary"
          testID="stores-reopen"
        />
      }
    >
      <View style={styles.means} testID="stores-closed">
        <Text style={styles.ready}>{t('auth.stores.closing.closedTitle')}</Text>
        <Text style={styles.mean}>{t('auth.stores.closing.closedBody')}</Text>
      </View>
    </StaffShell>
  );
}

const styles = StyleSheet.create({
  lead: { ...type.body, color: color.text, paddingTop: space.md },
  rows: { marginHorizontal: -space.lg, marginTop: space.md },
  number: {
    width: space['2xl'],
    height: space['2xl'],
    borderRadius: radius.full,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: { ...type.bodySm, fontWeight: '600', color: color.textMuted },
  means: { paddingTop: space.md, gap: space.md },
  ready: { ...type.bodyBold, color: color.text },
  mean: { ...type.body, color: color.text },
});
