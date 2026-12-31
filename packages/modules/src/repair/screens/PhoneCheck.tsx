/**
 * PhoneCheck — walking the shelves: every phone still in the store in servisan number order, and a
 * tap ticks the one in hand. Typing part of a number narrows the list, and a tick clears the box for
 * the next. Saving records the unticked ones as not found, which flags them in Perlu dicek. Leaving
 * with ticks asks first. "HP tanpa nota" notes a phone on the shelf that has no servisan, for the
 * main owner to look into.
 */
import { joinFactsWhole, t } from '@bolusi/i18n';
import {
  AppShell,
  Button,
  ConfirmSheet,
  ListRow,
  OutcomeState,
  PhotoSlot,
  Rows,
  SearchField,
  Section,
  Text,
  TextButton,
  TextInput,
  TileGrid,
  bleedMargins,
  radius,
  space,
  touch,
  useBleed,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { technicianLabel } from '../labels.js';
import { capturedThumbnailRef, type DiscardGuard } from '../../screen-kit/index.js';
import { MAX_UNLISTED_WHAT } from '../constants.js';
import { ticketStatus } from '../flows.js';
import { tn } from '../i18n.js';
import {
  checkDoneText,
  unlistedName,
  usePhoneCheck,
  useUnlistedForm,
  type PhoneCheckDone,
  type UnlistedPhone,
} from '../phone-check-state.js';
import {
  FlowScreen,
  PhotoThumb,
  QueryView,
  StatusChip,
  repairStyles,
  type RepairChrome,
} from './parts.js';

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
  const [saved, setSaved] = useState<PhoneCheckDone | null>(null);
  const [adding, setAdding] = useState(false);
  const bleed = useBleed();

  const dirty = check.dirty && saved === null;
  useEffect(() => {
    onRegisterDiscardGuard?.(dirty ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterDiscardGuard?.(null);
  }, [dirty, onRegisterDiscardGuard]);

  const save = (): void => {
    setAsking(false);
    void check.save().then((done) => {
      if (done !== undefined) setSaved(done);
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
            onPress={() => onDone(saved.missing)}
            testID={`${testID}.close`}
          />
        }
        testID={`${testID}.done`}
      >
        <OutcomeState
          tone={saved.missing === 0 ? 'success' : 'warning'}
          icon={saved.missing === 0 ? 'success' : 'warning'}
          title={tn('repair.check.saved')}
          message={checkDoneText(saved, check.total)}
          testID={`${testID}.outcome`}
        />
      </AppShell>
    );
  }

  if (adding) {
    return (
      <UnlistedStep
        chrome={chrome}
        onAdd={(phone) => {
          check.addUnlisted(phone);
          setAdding(false);
        }}
        onCancel={() => setAdding(false)}
        testID={`${testID}.unlisted`}
      />
    );
  }

  const rows = check.shown(text);
  const found = check.total - check.missing;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.check.title')}
      dirty="asks"
      onBack={() => (dirty ? setPendingLeave(() => onCancel) : onCancel())}
      help={tn('repair.check.intro')}
      question={
        check.total === 0 ? undefined : tn('repair.check.progress', { found, total: check.total })
      }
      primaryLabel={tn('repair.check.save')}
      primaryDisabled={check.total === 0 && check.unlisted.length === 0}
      onPrimary={() => (check.missing === 0 ? save() : setAsking(true))}
      secondary={
        check.mayAddUnlisted
          ? {
              label: tn('repair.check.unlistedOpen'),
              onPress: () => setAdding(true),
              testID: `${testID}.unlisted`,
            }
          : undefined
      }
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
        {(phones) => (
          <>
            {check.unlisted.length === 0 ? null : (
              <Section
                first
                title={tn('repair.check.unlisted')}
                count={check.unlisted.length}
                testID={`${testID}.unlistedRows`}
              >
                <Rows style={bleedMargins(bleed)}>
                  {check.unlisted.map((phone, index) => (
                    <ListRow
                      key={phone.photo?.mediaId ?? `${String(index)}:${String(phone.what)}`}
                      primaryText={unlistedName(phone, index)}
                      leading={
                        phone.photo === null ? undefined : (
                          <View style={styles.thumb}>
                            <PhotoThumb
                              photo={capturedThumbnailRef(phone.photo)}
                              testID={`${testID}.unlistedRow.${String(index)}.photo`}
                            />
                          </View>
                        )
                      }
                      trailing={
                        <TextButton
                          label={tn('repair.check.unlistedRemove')}
                          edge="end"
                          onPress={() => check.removeUnlisted(phone)}
                          testID={`${testID}.unlistedRow.${String(index)}.remove`}
                        />
                      }
                      bleed={bleed}
                      testID={`${testID}.unlistedRow.${String(index)}`}
                    />
                  ))}
                </Rows>
              </Section>
            )}
            {phones.length === 0 ? (
              <Text style={repairStyles.muted} testID={`${testID}.empty`}>
                {tn('repair.board.empty.inStore')}
              </Text>
            ) : (
              <>
                <View style={check.unlisted.length === 0 ? undefined : styles.afterUnlisted}>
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
                      const holder = technicianLabel(row);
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
            )}
          </>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** A phone on the shelf without a slip: a photo of it, or what it is. */
function UnlistedStep({
  chrome,
  onAdd,
  onCancel,
  testID,
}: {
  readonly chrome: RepairChrome;
  readonly onAdd: (phone: UnlistedPhone) => void;
  readonly onCancel: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useUnlistedForm(onAdd);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.check.unlisted')}
      dirty={form.dirty}
      onBack={onCancel}
      primaryLabel={tn('repair.check.unlistedAdd')}
      onPrimary={form.add}
      primaryDisabled={form.missing !== null}
      primaryHint={form.missing ?? undefined}
      busy={false}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.step}>
        <TileGrid>
          <PhotoSlot
            label={tn(form.photo === null ? 'repair.check.unlistedPhoto' : 'repair.photo.retake')}
            image={
              form.photo === null ? null : (
                <PhotoThumb
                  photo={capturedThumbnailRef(form.photo)}
                  testID={`${testID}.photo.thumb`}
                />
              )
            }
            actionLabel={tn('repair.photo.take')}
            onPress={form.take}
            testID={`${testID}.photo`}
          />
        </TileGrid>
        <TextInput
          label={tn('repair.check.unlistedWhat')}
          placeholder={tn('repair.check.unlistedExample')}
          value={form.what}
          onChangeText={form.setWhat}
          maxLength={MAX_UNLISTED_WHAT}
          testID={`${testID}.what`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  afterUnlisted: { marginTop: space.xl },
  rows: { marginTop: space.md },
  none: { marginTop: space.lg },
  step: { gap: space.xl, paddingTop: space.md },
  thumb: { width: touch.min, height: touch.min, borderRadius: radius.sm, overflow: 'hidden' },
});
