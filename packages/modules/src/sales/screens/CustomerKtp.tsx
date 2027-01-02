/**
 * "Foto KTP" on the phone (sales/customer-ktp.tsx): the line that says whether a customer's KTP is
 * kept, with the way to keep one; the step that photographs and checks it; and an owner's view.
 */
import { t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import {
  Button,
  color,
  Fact,
  FactGrid,
  InlineAction,
  PhotoSlot,
  PhotoViewer,
  radius,
  space,
  Text,
  TextButton,
  TextInput,
  TileGrid,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  capturedThumbnailRef,
  useDoneNote,
  useThumbnailState,
  type ThumbnailLoader,
} from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import {
  ktpAction,
  ktpKeptBy,
  ktpLineText,
  ktpText,
  useCustomerKtps,
  useKtpAccess,
  useKtpForm,
} from '../customer-ktp.js';
import { useCustomer } from '../customer-page.js';
import { tsales } from '../i18n.js';
import { formatNik } from '../ktp.js';
import { useSalesRuntime } from '../runtime.js';

/** On a bon and a Titipan: whether this customer's KTP is kept, and "Foto KTP" beside it. */
export function KtpLine({
  customerId,
  onRead,
  testID,
}: {
  readonly customerId: string;
  readonly onRead: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const access = useKtpAccess();
  const customer = useCustomer(customerId);
  const row = customer.status === 'ready' ? customer.data : null;
  if (row === null || !access.keep) return null;
  return (
    <InlineAction
      action={
        <TextButton
          label={ktpAction(row)}
          icon="camera"
          onPress={onRead}
          edge="end"
          testID={testID}
        />
      }
    >
      <Text style={styles.line} testID={`${testID}.state`}>
        {ktpLineText(row)}
      </Text>
    </InlineAction>
  );
}

const noPhoto: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

/** The photo itself, filling what it stands in. */
function KtpPhoto({
  photo,
  testID,
}: {
  readonly photo: MediaRef;
  readonly testID: string;
}): React.JSX.Element {
  const load = useSalesRuntime().loadThumbnail ?? noPhoto;
  const state = useThumbnailState(load, capturedThumbnailRef(photo));
  return <ThumbnailView state={state} full testID={testID} />;
}

/** The whole KTP, as wide as the screen, large enough to read. */
function KtpCard({
  photo,
  small = false,
  testID,
}: {
  readonly photo: MediaRef;
  /** Leaves room for the fields to check under it. */
  readonly small?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View
      style={[styles.photo, small && styles.small]}
      accessibilityLabel={tsales('sales.ktp.photo')}
    >
      <KtpPhoto photo={photo} testID={testID} />
    </View>
  );
}

/** The camera, then the NIK and name to compare with the card, then "Simpan KTP". */
export function KtpStep({
  chrome,
  customerId,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const { say } = useDoneNote();
  const customer = useCustomer(customerId);
  const name = customer.status === 'ready' ? (customer.data?.name ?? null) : null;
  const form = useKtpForm(customerId, name, {
    onDone: () => {
      say(tsales('sales.ktp.saved'));
      onDone();
    },
    onCancel: onDone,
  });
  const [zoomed, setZoomed] = useState(false);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tsales('sales.customerList.discard.title'),
      message: tsales('sales.ktp.discard'),
      confirm: tsales('sales.customerList.discard.confirm'),
      keep: tsales('sales.customerList.discard.keep'),
    },
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.ktp.title')}
      dirty="asks"
      over
      onBack={() => discard.requestLeave(onDone)}
      overlay={
        zoomed && form.photo !== null ? (
          <PhotoViewer
            photos={[{ key: form.photo.mediaId, label: tsales('sales.ktp.photo') }]}
            initialIndex={0}
            renderImage={() =>
              form.photo === null ? null : (
                <KtpPhoto photo={form.photo} testID={`${testID}.photoFull`} />
              )
            }
            onClose={() => setZoomed(false)}
            labels={{
              close: t('core.action.close'),
              share: t('core.action.close'),
              position: () => name ?? '',
              shareFailed: '',
            }}
            testID={`${testID}.viewer`}
          />
        ) : (
          (discard.overlay ?? undefined)
        )
      }
      primaryLabel={tsales('sales.ktp.save')}
      onPrimary={form.save}
      primaryDisabled={form.hint !== null || form.reading}
      primaryHint={form.hint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.body}>
        {name === null ? null : <Text style={styles.heading}>{name}</Text>}
        {form.photo === null ? (
          <TileGrid min={2}>
            <PhotoSlot
              label={tsales('sales.ktp.photo')}
              actionLabel={tsales('sales.ktp.takePhoto')}
              image={null}
              onPress={form.take}
              testID={`${testID}.photo`}
            />
          </TileGrid>
        ) : (
          <View style={styles.gap}>
            {/* Opened whole: the digits are compared with what is typed under it. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tsales('sales.ktp.enlarge')}
              onPress={() => setZoomed(true)}
              testID={`${testID}.enlarge`}
            >
              <KtpCard photo={form.photo} small testID={`${testID}.photo`} />
            </Pressable>
            <InlineAction
              // What the photo was read as is a sentence or two: the button goes under it.
              besideMax={0}
              action={
                <TextButton
                  label={tsales('sales.ktp.takeAgain')}
                  icon="camera"
                  edge="end"
                  onPress={form.take}
                  testID={`${testID}.again`}
                />
              }
            >
              {form.note === null ? null : (
                <Text
                  style={form.note.warning ? styles.warning : styles.note}
                  testID={`${testID}.note`}
                >
                  {form.note.text}
                </Text>
              )}
            </InlineAction>
          </View>
        )}
        <TextInput
          label={tsales('sales.ktp.nik')}
          value={form.nik}
          onChangeText={form.setNik}
          keyboardType="number-pad"
          errorMessage={form.nikProblem ?? undefined}
          testID={`${testID}.nik`}
        />
        <TextInput
          label={tsales('sales.ktp.name')}
          value={form.name}
          onChangeText={form.setName}
          autoCapitalize="characters"
          testID={`${testID}.name`}
        />
        <Text style={styles.note} testID={`${testID}.private`}>
          {tsales('sales.ktp.private')}
        </Text>
      </View>
    </FlowScreen>
  );
}

/** An owner's view of the KTPs kept for a customer, the one in force first. */
export function KtpViewStep({
  chrome,
  customerId,
  onBack,
  onReplace,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly onBack: () => void;
  /** "Ganti KTP", for who may keep one. */
  readonly onReplace: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const access = useKtpAccess();
  const [retry, setRetry] = useState(0);
  const kept = useCustomerKtps(customerId, retry);
  const customer = useCustomer(customerId);
  const name = customer.status === 'ready' ? (customer.data?.name ?? null) : null;
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.ktp.title')}
      dirty={false}
      onBack={onBack}
      bottomAction={
        access.keep ? (
          <Button
            label={tsales('sales.ktp.replace')}
            variant="secondary"
            onPress={onReplace}
            fill
            testID={`${testID}.replace`}
          />
        ) : undefined
      }
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={kept}
        onBack={onBack}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {(rows) => (
          <View style={styles.kept}>
            {name === null ? null : <Text style={styles.heading}>{name}</Text>}
            {rows.length === 0 ? (
              <Text style={styles.note}>{tsales('sales.ktp.notYet')}</Text>
            ) : null}
            {rows.map((row) => (
              <View key={row.id} style={styles.card} testID={`${testID}.row.${row.id}`}>
                {row.photo === null ? null : (
                  <KtpCard photo={row.photo} testID={`${testID}.photo.${row.id}`} />
                )}
                <FactGrid>
                  <Fact label={tsales('sales.ktp.nik')} value={formatNik(row.nik)} wide />
                  <Fact label={tsales('sales.ktp.name')} value={row.name} wide />
                </FactGrid>
                <Text style={styles.note}>{ktpKeptBy(row)}</Text>
              </View>
            ))}
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** "KTP" among a customer's facts: kept or not, keeping one, and for owners opening it. */
export function KtpFact({
  row,
  onRead,
  onSee,
  testID,
}: {
  readonly row: { readonly ktpAt: number | null };
  readonly onRead: () => void;
  readonly onSee: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const access = useKtpAccess();
  if (!access.keep && row.ktpAt === null) return null;
  return (
    <Fact
      label={tsales('sales.ktp.label')}
      value={ktpText(row)}
      // Whoever may open a kept one replaces it there, beside what it says now.
      action={
        access.see && row.ktpAt !== null ? (
          <TextButton label={tsales('sales.ktp.see')} onPress={onSee} testID={`${testID}.see`} />
        ) : access.keep ? (
          <TextButton label={ktpAction(row)} onPress={onRead} testID={`${testID}.read`} />
        ) : undefined
      }
      wide
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg },
  heading: { ...type.title, color: color.text },
  line: { ...type.body, color: color.text },
  note: { ...type.bodySm, color: color.textMuted },
  warning: { ...type.bodySm, color: color.warning, fontWeight: '600' },
  gap: { gap: space.sm },
  small: { aspectRatio: undefined, height: 144 },
  kept: { gap: space.xl },
  card: { gap: space.md },
  // A KTP is a bank card's shape.
  photo: {
    width: '100%',
    aspectRatio: 1.586,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: color.surfaceAlt,
  },
});
