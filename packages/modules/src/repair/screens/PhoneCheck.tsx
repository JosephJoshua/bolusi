/**
 * PhoneCheck — walking the shelves: every phone still in the store in servisan number order, and a
 * tap ticks the one in hand. Typing part of a number narrows the list, and a tick clears the box for
 * the next. Saving records the unticked ones as not found, which flags them in Perlu dicek. Leaving
 * with ticks asks first.
 */
import { joinFactsWhole, t } from '@bolusi/i18n';
import {
  AppShell,
  Button,
  ConfirmSheet,
  ListRow,
  OutcomeState,
  Rows,
  SearchField,
  Text,
  bleedMargins,
  space,
  useBleed,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { ticketStatus } from '../flows.js';
import { tn } from '../i18n.js';
import { usePhoneCheck } from '../phone-check-state.js';
import { FlowScreen, QueryView, StatusChip, repairStyles, type RepairChrome } from './parts.js';

export interface PhoneCheckProps {
  readonly chrome: RepairChrome;
  readonly onCancel: () => void;
  /** Saved: how many phones were not found. */
  readonly onDone: (missing: number) => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function PhoneCheck({
  chrome,
  onCancel,
  onDone,
  onRegisterDiscardGuard,
  testID = 'repair.check',
}: PhoneCheckProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const check = usePhoneCheck(reloadNonce);
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const bleed = useBleed();

  const dirty = check.ticked.size > 0 && saved === null;
  useEffect(() => {
    onRegisterDiscardGuard?.(dirty ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterDiscardGuard?.(null);
  }, [dirty, onRegisterDiscardGuard]);

  const save = (): void => {
    setAsking(false);
    void check.save().then((done) => {
      if (done !== undefined) setSaved(done.missing);
    });
  };

  if (saved !== null) {
    return (
      <AppShell
        title={tn('repair.check.title')}
        titleVariant="detail"
        syncChip={chrome.syncChip}
        avatar={chrome.avatar}
        bottomAction={
          <Button
            label={tn('repair.check.close')}
            onPress={() => onDone(saved)}
            testID={`${testID}.close`}
          />
        }
        testID={`${testID}.done`}
      >
        <OutcomeState
          tone={saved === 0 ? 'success' : 'warning'}
          icon={saved === 0 ? 'success' : 'warning'}
          title={tn('repair.check.saved')}
          message={
            saved === 0
              ? tn('repair.check.allFound')
              : tn('repair.check.savedMissing', { count: saved })
          }
          testID={`${testID}.outcome`}
        />
      </AppShell>
    );
  }

  const rows = check.shown(text);
  const found = check.total - check.missing;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.check.title')}
      onBack={() => (dirty ? setPendingLeave(() => onCancel) : onCancel())}
      {...(check.total === 0
        ? {}
        : {
            question: tn('repair.check.progress', { found, total: check.total }),
            primaryLabel: tn('repair.check.save'),
            onPrimary: () => (check.missing === 0 ? save() : setAsking(true)),
          })}
      busy={check.runner.busy}
      errorCode={check.runner.errorCode}
      onClearError={check.runner.clearError}
      overlay={
        asking ? (
          <ConfirmSheet
            title={tn('repair.check.confirmTitle', { count: check.missing })}
            message={tn('repair.check.confirmMessage')}
            confirmLabel={tn('repair.check.save')}
            tone="primary"
            onConfirm={save}
            cancelLabel={tn('repair.check.keepChecking')}
            onCancel={() => setAsking(false)}
            testID={`${testID}.confirm`}
          />
        ) : pendingLeave !== null ? (
          <ConfirmSheet
            title={tn('repair.check.discardTitle')}
            message={tn('repair.check.discardMessage')}
            confirmLabel={tn('repair.check.discard')}
            tone="destructive"
            onConfirm={() => {
              const proceed = pendingLeave;
              setPendingLeave(null);
              proceed();
            }}
            cancelLabel={tn('repair.check.keepChecking')}
            onCancel={() => setPendingLeave(null)}
            testID={`${testID}.discard`}
          />
        ) : null
      }
      testID={testID}
    >
      <QueryView
        query={check.phones}
        onBack={onCancel}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(phones) =>
          phones.length === 0 ? (
            <Text style={repairStyles.muted} testID={`${testID}.empty`}>
              {tn('repair.board.empty.inStore')}
            </Text>
          ) : (
            <>
              <Text style={repairStyles.muted}>{tn('repair.check.intro')}</Text>
              <View style={styles.search}>
                <SearchField
                  placeholder={tn('repair.check.searchHint')}
                  accessibilityLabel={t('core.action.search')}
                  clearLabel={tn('repair.board.clearSearch')}
                  value={text}
                  onChangeText={setText}
                  testID={`${testID}.search`}
                />
              </View>
              {rows.length === 0 ? (
                <Text style={[repairStyles.muted, styles.none]} testID={`${testID}.noMatches`}>
                  {tn('repair.check.noMatches')}
                </Text>
              ) : (
                <Rows style={[styles.rows, bleedMargins(bleed)]} testID={`${testID}.rows`}>
                  {rows.map((row) => {
                    const device = [row.deviceBrand, row.deviceModel]
                      .filter((part) => part !== '')
                      .join(' ');
                    const holder = row.technicianName ?? tn('repair.ticket.unassigned');
                    return (
                      <ListRow
                        key={row.id}
                        primaryText={row.ticketNumber}
                        // Each fact stays whole, so a large font wraps between them, never inside.
                        secondaryText={joinFactsWhole([row.customerName, device, holder])}
                        emphasis
                        checked={check.ticked.has(row.id)}
                        onPress={() => {
                          check.toggle(row.id);
                          // The next phone is typed afresh: the list comes back whole.
                          if (text !== '') setText('');
                        }}
                        below={
                          <StatusChip
                            status={ticketStatus(row)}
                            testID={`${testID}.status.${row.id}`}
                          />
                        }
                        bleed={bleed}
                        freshId={row.id}
                        testID={`${testID}.row.${row.id}`}
                      />
                    );
                  })}
                </Rows>
              )}
            </>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  search: { marginTop: space.md },
  rows: { marginTop: space.md },
  none: { marginTop: space.lg },
});
