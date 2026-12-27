/**
 * PrintSettingsScreen — what this store's slips print besides the servisan: the header (name,
 * address, phone, logo) and the terms on each slip. The owner edits them here; every device in the
 * store prints them. The terms start as the app's own, so the owner edits rather than writes them.
 * Leaving with unsaved changes asks first.
 */
import {
  ConfirmSheet,
  SwitchRow,
  TextButton,
  TextInput,
  color,
  radius,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { MediaRefMime } from '@bolusi/schemas';

import { type DiscardGuard } from '../../screen-kit/index.js';
import { MAX_RECEIPT_NOTE } from '../constants.js';
import { tn } from '../i18n.js';
import { type PrintSettingsLogo } from '../print-settings-form.js';
import type { PrintSettings } from '../queries.js';
import { FlowScreen, QueryView, Section, repairStyles, type RepairChrome } from './parts.js';
import { usePrintSettings, usePrintStoreName, useRepairThumbnail } from '../runtime.js';
import { usePrintSettingsForm } from '../settings-forms.js';

export interface PrintSettingsScreenProps {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function PrintSettingsScreen({
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID = 'repair.printSettings',
}: PrintSettingsScreenProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const settings = usePrintSettings(reloadNonce);
  return (
    <QueryView
      query={settings}
      onBack={onClose}
      onRetry={() => setReloadNonce((n) => n + 1)}
      testID={testID}
    >
      {(saved) => (
        <SettingsForm
          saved={saved}
          chrome={chrome}
          onClose={onClose}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
          testID={testID}
        />
      )}
    </QueryView>
  );
}

type Logo = PrintSettingsLogo;

function SettingsForm({
  saved,
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID,
}: {
  readonly saved: PrintSettings;
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const settings = usePrintSettingsForm(saved);
  const { runner, form, edit, dirty } = settings;
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const storeName = usePrintStoreName();

  useEffect(() => {
    onRegisterDiscardGuard?.(dirty ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterDiscardGuard?.(null);
  }, [dirty, onRegisterDiscardGuard]);

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.printSettings.title')}
      dirty="asks"
      onBack={() => (dirty ? setPendingLeave(() => onClose) : onClose())}
      primaryLabel={tn('repair.printSettings.save')}
      onPrimary={() => settings.save(onClose)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      notice={settings.notice}
      onClearNotice={settings.clearNotice}
      overlay={
        pendingLeave === null ? null : (
          <ConfirmSheet
            title={tn('repair.options.discardTitle')}
            message={tn('repair.options.discardMessage')}
            confirmLabel={tn('repair.options.discard')}
            onConfirm={() => {
              const proceed = pendingLeave;
              setPendingLeave(null);
              proceed();
            }}
            cancelLabel={tn('repair.options.keepEditing')}
            onCancel={() => setPendingLeave(null)}
            testID={`${testID}.discard`}
          />
        )
      }
      testID={testID}
    >
      <Section first title={tn('repair.printSettings.header')} testID={`${testID}.header`}>
        {!settings.canPickLogo && form.logo === null ? null : (
          // The logo and whether dot-matrix prints it read as one setting.
          <View style={styles.logoGroup}>
            <LogoRow
              logo={form.logo}
              canPick={settings.canPickLogo}
              disabled={runner.busy}
              onPick={settings.pickLogo}
              onRemove={() => edit({ logo: null, logoOnDotMatrix: false })}
              testID={`${testID}.logo`}
            />
            {form.logo === null ? null : (
              <SwitchRow
                label={tn('repair.printSettings.logoOnDotMatrix')}
                caption={tn('repair.printSettings.logoOnDotMatrixHint')}
                value={form.logoOnDotMatrix}
                onValueChange={(logoOnDotMatrix) => edit({ logoOnDotMatrix })}
                testID={`${testID}.logoOnDotMatrix`}
              />
            )}
          </View>
        )}
        <View style={form.logo === null && !settings.canPickLogo ? undefined : styles.afterLogo}>
          <TextInput
            label={tn('repair.printSettings.name')}
            value={form.name}
            onChangeText={(name) => edit({ name })}
            maxLength={100}
            // A shop's own name ("Bolusi Cell") is not a dictionary word to correct.
            autoCorrect={false}
            testID={`${testID}.name`}
          />
          {storeName === '' ? null : (
            <Text style={repairStyles.caption}>
              {tn('repair.printSettings.nameHint', { name: storeName })}
            </Text>
          )}
        </View>
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.printSettings.address')}
            value={form.address}
            onChangeText={(address) => edit({ address })}
            maxLength={300}
            multiline
            testID={`${testID}.address`}
          />
        </View>
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.printSettings.phone')}
            value={form.phone}
            onChangeText={(phone) => edit({ phone })}
            errorMessage={settings.phoneError}
            maxLength={100}
            keyboardType="phone-pad"
            testID={`${testID}.phone`}
          />
        </View>
      </Section>
      <Section title={tn('repair.printSettings.terms')} testID={`${testID}.terms`}>
        {/* Said once for both lists, before them. */}
        <Text style={styles.termsHint}>{tn('repair.printSettings.termsHint')}</Text>
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.printSettings.intakeTerms')}
            value={form.intakeTerms}
            onChangeText={(intakeTerms) => edit({ intakeTerms })}
            maxLength={2000}
            multiline
            testID={`${testID}.intakeTerms`}
          />
          {settings.daysHint === undefined ? null : (
            <Text style={[repairStyles.caption, styles.daysHint]}>{settings.daysHint}</Text>
          )}
        </View>
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.printSettings.handoverTerms')}
            value={form.handoverTerms}
            onChangeText={(handoverTerms) => edit({ handoverTerms })}
            maxLength={2000}
            multiline
            testID={`${testID}.handoverTerms`}
          />
        </View>
      </Section>
      <Section title={tn('repair.printSettings.receipt')} testID={`${testID}.receipt`}>
        <TextInput
          label={tn('repair.printSettings.receiptNote')}
          value={form.receiptNote}
          onChangeText={(receiptNote) => edit({ receiptNote })}
          maxLength={MAX_RECEIPT_NOTE}
          multiline
          testID={`${testID}.receiptNote`}
        />
        <Text style={repairStyles.caption}>{tn('repair.printSettings.receiptNoteHint')}</Text>
      </Section>
    </FlowScreen>
  );
}

function LogoRow({
  logo,
  canPick,
  disabled,
  onPick,
  onRemove,
  testID,
}: {
  readonly logo: Logo | null;
  readonly canPick: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
  readonly onRemove: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const thumbnail = useRepairThumbnail(
    logo === null ? null : { kind: 'signed', ...logo, mime: logo.mime as MediaRefMime },
  );
  return (
    <View style={styles.logoRow} testID={testID}>
      <View style={styles.logoBox}>
        {thumbnail.kind === 'ready' && logo !== null ? (
          <Image
            source={{ uri: thumbnail.uri }}
            contentFit="contain"
            style={styles.logo}
            testID={`${testID}.image`}
          />
        ) : (
          <Text style={repairStyles.caption}>{tn('repair.printSettings.logo')}</Text>
        )}
      </View>
      <View style={styles.logoActions}>
        {canPick ? (
          <TextButton
            label={tn(
              logo === null ? 'repair.printSettings.pickLogo' : 'repair.printSettings.changeLogo',
            )}
            icon={logo === null ? 'add' : undefined}
            onPress={onPick}
            disabled={disabled}
            testID={`${testID}.pick`}
          />
        ) : null}
        {logo === null ? null : (
          <TextButton
            label={tn('repair.printSettings.removeLogo')}
            tone="danger"
            onPress={onRemove}
            disabled={disabled}
            testID={`${testID}.remove`}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  logoGroup: { gap: space.md },
  // The logo and the typed lines are two groups of the header.
  afterLogo: { marginTop: space.xl },
  daysHint: { marginTop: space.xs },
  termsHint: { ...type.bodySm, color: color.textMuted },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  logoBox: {
    width: 120,
    height: 72,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.sm,
  },
  logo: { width: '100%', height: '100%' },
  logoActions: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: -space.sm },
});
