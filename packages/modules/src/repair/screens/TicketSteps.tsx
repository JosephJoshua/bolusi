/**
 * The full-screen steps a ticket action opens: work photos, a note or reason, picking a technician,
 * a price change and deciding a technician's proposal. Each runs one command, stays put with the
 * refusal shown when it fails, and calls `onDone` when it lands.
 */
import { formatMoney, t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import {
  Banner,
  CoachedView,
  color,
  Fact,
  FactGrid,
  Icon,
  IconChoice,
  type IconName,
  ListRow,
  numeric,
  PhotoSlot,
  radius,
  SegmentedControl,
  size,
  space,
  Chip,
  Text,
  TextButton,
  TextInput,
  TileGrid,
  ChipWrap,
  ToggleChip,
  type,
  Rows,
  bleedMargins,
  useBleed,
} from '@bolusi/ui';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  UNREPAIRABLE_REASONS,
  WORK_PHOTOS_MAX,
  type UnrepairableReason,
  type WorkPhotoStage,
} from '../constants.js';
import { useChangeCancelFee, type CancelFeeTicket } from '../cancel-fee-ask.js';
import { useDownPaymentForm } from '../down-payment-form.js';
import { type QuoteLineRow, type TicketDetailRow } from '../queries.js';
import {
  type ActionRunner,
  type BulkOutcome,
  type BulkRow,
  type DiscardGuard,
} from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { groupedRupiah } from '../../shared/rupiah.js';
import type { OutsideJob } from '../outside-jobs.js';
import type { StoreJobOut } from '../store-jobs.js';
import { usePriceOutsideJob, type OutsidePriceForm } from '../outside-pay.js';

import { useDecideChoice, useOfferPrices } from '../offer-prices.js';
import { useAssignMany, useAssignTechnician } from '../assign-technician.js';
import { useCancelTicket } from '../cancel-ticket.js';
import {
  useMarkLost,
  type LostFacts,
  useMarkUnrepairable,
  useReleaseDevice,
  useSendDeviceOut,
  useTakeDeviceBack,
  useReopenCancelled,
  useUndoHandover,
  useWaitForParts,
  useWorkPhotos,
  withPhotoAt,
} from '../work-steps.js';
import { useRepairTypesPick } from '../repair-types-pick.js';
import { useChangeClaimReason } from '../claim-reason-pick.js';
import type { ClaimReason } from '../claim-reason.js';
import { ClaimReasonPicker } from './ClaimReasonPicker.js';
import { GradePicker } from './GradePicker.js';
import { LastPaidNote } from './LastPaidNote.js';
import {
  useDecideProposal,
  usePriceChange,
  usePriceCorrection,
  type PriceChangeDone,
} from '../price-change.js';
import { tn, type RepairKey } from '../i18n.js';
import {
  DOWN_PAYMENT_AMOUNT_KEY,
  PRICE_KIND_KEY,
  endFeeLabel,
  optionLabel,
  technicianFacts,
  unrepairableReasonLabel,
} from '../labels.js';
import {
  acceptsRupiahText,
  capturedThumbnailRef,
  parseRupiah,
  toggled,
  type DownPaymentGap,
  type DownPaymentMode,
  type PriceKind,
  type StaleStep,
} from '../flows.js';
import {
  FlowScreen,
  PhotoThumb,
  QueryView,
  Section,
  repairStyles,
  type RepairChrome,
} from './parts.js';
import { useDiscardConfirm } from './discard.js';
import { useRepairRuntime } from '../runtime.js';
import { tm } from '../../money/i18n.js';
import { QrisNotes } from '../../money/screens/PaymentLines.js';
import { PaymentMethodField } from '../../money/screens/PaymentMethodField.js';
import { QrisStep, useQrStepBack } from '../../money/screens/QrisStep.js';
import type { ItemRow } from '../../inventory/queries.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { PartSearchList } from '../../inventory/screens/UsedParts.js';
import { useAddNote, useChangeReadyBy, useLogCall } from '../ready-by-and-notes.js';
import { usePartSearch } from '../../inventory/take-part.js';

export interface StepProps {
  readonly chrome: RepairChrome;
  readonly ticketId: string;
  /** Set once the ticket changed elsewhere and this step can no longer finish. */
  readonly stale: StaleStep | null;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  /** Lets hardware back ask before dropping photos this step has taken. */
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

// ── work photos ───────────────────────────────────────────────────────────────────────────────

/**
 * Before photos to start work, or after photos (and a note) to mark it repaired. At least one photo
 * is required either way (owner decision, 2026-10-25).
 */
export function WorkPhotosStep({
  chrome,
  ticketId,
  stale,
  stage,
  claimOf,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = `repair.work.${stage}`,
}: StepProps & {
  readonly stage: WorkPhotoStage;
  /** The servisan a warranty claim is on: finishing it also asks why the phone came back. */
  readonly claimOf: string | null;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, photos, setPhotos, note, setNote, claimReason, missing, copy, dirty, submit } =
    useWorkPhotos(ticketId, stage, claimOf, onDone);
  const discard = useDiscardConfirm({
    // Nothing to keep once the step cannot finish: leaving it goes straight back.
    dirty: stale === null && dirty,
    onRegisterDiscardGuard,
    testID,
  });

  return (
    <FlowScreen
      chrome={chrome}
      title={tn(copy.title)}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn(copy.submit)}
      onPrimary={submit}
      primaryDisabled={missing !== null}
      primaryHint={missing ?? undefined}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      {claimReason === null ? null : (
        <View style={styles.claimReason}>
          <ClaimReasonPicker pick={claimReason} testID={`${testID}.claimReason`} />
        </View>
      )}
      <Text style={claimReason === null ? repairStyles.muted : styles.photoLabel}>
        {tn(copy.hint)}
      </Text>
      <WorkPhotoGrid {...{ photos, setPhotos, runner }} shot={copy.shot} testID={testID} />
      {stage === 'after' ? (
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.work.repairNote')}
            value={note}
            onChangeText={setNote}
            multiline
            testID={`${testID}.note`}
          />
        </View>
      ) : null}
    </FlowScreen>
  );
}

/** The photos taken so far, each to take again, and the tile that takes the next one. */
function WorkPhotoGrid({
  photos,
  setPhotos,
  runner,
  shot,
  testID,
}: {
  readonly photos: readonly MediaRef[];
  readonly setPhotos: Dispatch<SetStateAction<readonly MediaRef[]>>;
  readonly runner: ActionRunner;
  /** What each photo is called: "Foto sesudah {n}". */
  readonly shot: RepairKey;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const take = (index: number): void => {
    void runner
      .run(() => runtime.capturePhoto({ title: tn(shot, { n: index + 1 }) }))
      .then((captured) => {
        if (captured !== undefined && captured !== null)
          setPhotos((current) => withPhotoAt(current, index, captured.mediaRef));
      });
  };
  return (
    <View style={repairStyles.gap}>
      <TileGrid testID={`${testID}.grid`}>
        {photos.map((photo, index) => (
          <PhotoSlot
            key={photo.mediaId}
            // The photo says which one it is; the line under it, what a tap does.
            label={tn('repair.photo.retake')}
            image={
              <PhotoThumb
                photo={capturedThumbnailRef(photo)}
                testID={`${testID}.photo.${index}.thumb`}
              />
            }
            actionLabel={tn(shot, { n: index + 1 })}
            onPress={() => take(index)}
            testID={`${testID}.photo.${index}`}
          />
        ))}
        {photos.length < WORK_PHOTOS_MAX ? (
          <PhotoSlot
            key="take"
            label={tn(shot, { n: photos.length + 1 })}
            image={null}
            actionLabel={tn('repair.photo.take')}
            onPress={() => take(photos.length)}
            testID={`${testID}.take`}
          />
        ) : null}
      </TileGrid>
    </View>
  );
}

// ── beyond repair ─────────────────────────────────────────────────────────────────────────

const UNREPAIRABLE_ICON: Readonly<Record<UnrepairableReason, IconName>> = {
  board: 'boardFault',
  water: 'water',
  noPart: 'partFault',
  accountLocked: 'phoneLocked',
  other: 'edit',
};

/** Tidak bisa diperbaiki: why, a photo of it, and what the customer pays. */
export function UnrepairableStep({
  chrome,
  ticket,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.unrepairable',
}: Omit<StepProps, 'ticketId'> & {
  readonly ticket: TicketDetailRow;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useMarkUnrepairable(ticket, onDone);
  const { runner, missing } = form;
  const discard = useDiscardConfirm({
    dirty: stale === null && form.dirty,
    onRegisterDiscardGuard,
    testID,
  });
  // Another reason needs its words, so the field opens right under it; else they may follow the photos.
  const renderNote = (needed: boolean): React.JSX.Element => (
    <View style={repairStyles.gap}>
      <AskedPart asked={form.asks === 'note'}>
        <TextInput
          label={form.noteLabel}
          value={form.note}
          onChangeText={form.setNote}
          multiline
          autoFocus={needed}
          testID={`${testID}.note`}
        />
      </AskedPart>
    </View>
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.unrepairable.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.unrepairable.submit')}
      onPrimary={form.submit}
      primaryDisabled={missing !== null}
      primaryHint={missing ?? undefined}
      question={form.charges ?? undefined}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      {form.partsOut === null ? null : (
        <View style={styles.known}>
          <Banner variant="warning" message={form.partsOut} testID={`${testID}.partsOut`} />
        </View>
      )}
      <AskedPart asked={form.asks === 'reason'}>
        <IconChoice
          label={tn('repair.unrepairable.ask')}
          options={UNREPAIRABLE_REASONS.map((reason) => ({
            value: reason,
            icon: UNREPAIRABLE_ICON[reason],
            label: unrepairableReasonLabel(reason),
            hint: tn(`repair.unrepairable.hint.${reason}`),
          }))}
          value={form.reason}
          onChange={form.setReason}
          testID={`${testID}.reason`}
        />
      </AskedPart>
      {form.noteNeeded ? renderNote(true) : null}
      <Text style={[styles.photoLabel, styles.photosBelow]}>
        {tn('repair.unrepairable.photoHint')}
      </Text>
      <AskedPart asked={form.asks === 'photo'}>
        <WorkPhotoGrid
          photos={form.photos}
          setPhotos={form.setPhotos}
          runner={runner}
          shot="repair.unrepairable.shot"
          testID={testID}
        />
      </AskedPart>
      {form.noteNeeded ? null : renderNote(false)}
    </FlowScreen>
  );
}

// ── waiting for parts ─────────────────────────────────────────────────────────────────────

/**
 * "Waiting for parts": what is awaited, and for whoever reads the store's Barang, the part itself,
 * picked from the same list a part is taken from. Its technician is told when it comes in.
 */
export function WaitForPartsStep({
  chrome,
  ticketId,
  stale,
  device,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.note.waitForParts',
}: StepProps & {
  /** The phone being repaired: parts that fit it are offered first. */
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const bleed = useBleed();
  const {
    runner,
    note: text,
    setNote: setText,
    part,
    setPart,
    canPickPart,
    dirty,
    submit,
  } = useWaitForParts(ticketId, onDone);
  const [picking, setPicking] = useState(false);
  const discard = useDiscardConfirm({
    dirty: stale === null && dirty,
    onRegisterDiscardGuard,
    testID,
  });
  const inventory = runtime.inventory;

  if (picking && inventory !== undefined) {
    return (
      <InventoryRuntimeProvider runtime={inventory}>
        <AwaitedPartPicker
          chrome={chrome}
          device={device}
          pickedId={part?.itemId ?? null}
          onPick={(row) => {
            setPart({ itemId: row.id, name: row.name });
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
          testID={`${testID}.pick`}
        />
      </InventoryRuntimeProvider>
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.action.waitForParts')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.action.waitForParts')}
      onPrimary={submit}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <TextInput
        label={tn('repair.work.partsNote')}
        value={text}
        onChangeText={setText}
        multiline
        testID={`${testID}.text`}
      />
      {!canPickPart ? null : (
        <View style={styles.awaitedPart} testID={`${testID}.part`}>
          <Text style={[styles.feeLabel, styles.awaitedPartLabel]}>
            {tn('repair.work.awaitedPartOptional')}
          </Text>
          <Rows style={[bleedMargins(bleed), styles.awaitedPartRow]}>
            <ListRow
              primaryText={part?.name ?? tn('repair.work.pickPart')}
              emphasis={part !== null}
              filled={part !== null}
              onPress={() => setPicking(true)}
              showChevron
              bleed={bleed}
              testID={`${testID}.part.pick`}
            />
          </Rows>
          {part === null ? null : (
            <View style={styles.awaitedPartRemove}>
              <TextButton
                label={t('core.action.delete')}
                tone="danger"
                onPress={() => setPart(null)}
                edge="start"
                testID={`${testID}.part.remove`}
              />
            </View>
          )}
        </View>
      )}
    </FlowScreen>
  );
}

/**
 * The part a servisan waits for or a booking needs, picked from the store's spareparts; tapping one
 * picks it.
 */
export function AwaitedPartPicker({
  chrome,
  device,
  pickedId,
  onPick,
  onCancel,
  testID,
}: {
  readonly chrome: RepairChrome;
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  readonly pickedId: string | null;
  readonly onPick: (row: ItemRow) => void;
  readonly onCancel: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const search = usePartSearch(device);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.work.pickPart')}
      dirty={false}
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <PartSearchList
        search={search}
        device={device}
        pickedId={pickedId}
        onPick={onPick}
        onScanned={async (code) => {
          search.setText(code);
          const part = await search.partFor(code);
          if (part !== null) onPick(part);
        }}
        onBack={onCancel}
        testID={testID}
      />
    </FlowScreen>
  );
}

// ── cancel (owners; the counter asks one) ─────────────────────────────────────────────────────

/**
 * Cancel a servisan: the store's fee for its stage is filled in, the owner may change it, and the
 * reason is always required. The fee is what the customer signs for at handover. Someone who may
 * not cancel, or not at a fee that far below the store's, asks an owner instead (`onAsked`).
 */
export function CancelStep({
  chrome,
  ticketId,
  stale,
  finished,
  workStarted,
  price,
  claimOf,
  downPayment,
  discounted,
  onDone,
  onAsked,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.cancel',
}: StepProps & {
  /** Whether it was finished (`finishedRepair`): it is then cancelled down from its price. */
  readonly finished: boolean;
  readonly workStarted: boolean;
  /** The agreed repair price, which the store's fee never goes above. */
  readonly price: number;
  /** The discounts standing on the servisan, which a smaller fee counts with against a limit. */
  readonly discounted: number;
  /** Paid in so far: what is above the fee goes back at pickup. */
  readonly downPayment: number;
  /** The servisan this one is a warranty claim on, if it is one: then it is free to cancel. */
  readonly claimOf: string | null;
  readonly onAsked: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [reason, setReason] = useState('');
  // Null until the owner taps "Ubah"; the store's fee applies until then.
  const [feeText, setFeeText] = useState<string | null>(null);
  const cancel = useCancelTicket(
    { ticketId, finished, workStarted, price, claimOf, downPayment, discounted },
    { fee: feeText === null ? undefined : parseRupiah(feeText), reason },
    { onDone, onAsked },
  );
  const { runner, fees, standard, charged, changed, asking, room } = cancel;
  const discard = useDiscardConfirm({
    dirty: stale === null && (reason.trim() !== '' || feeText !== null),
    onRegisterDiscardGuard,
    testID,
  });
  const leave = (): void => discard.requestLeave(onCancel);

  return (
    <FlowScreen
      chrome={chrome}
      title={cancel.title}
      dirty="asks"
      onBack={leave}
      primaryLabel={cancel.submitLabel}
      primaryVariant={asking ? 'primary' : 'destructive'}
      onPrimary={cancel.submit}
      overlay={discard.overlay}
      primaryDisabled={!cancel.complete}
      primaryHint={cancel.hint}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      {cancel.partsOut === null ? null : (
        <View style={styles.known}>
          <Banner variant="warning" message={cancel.partsOut} testID={`${testID}.partsOut`} />
        </View>
      )}
      <Text style={[repairStyles.body, styles.consequence]} testID={`${testID}.consequence`}>
        {cancel.consequence}
      </Text>
      {cancel.askedBecause === null ? null : (
        <Text style={[repairStyles.caption, styles.consequence]} testID={`${testID}.asks`}>
          {cancel.askedBecause}
        </Text>
      )}
      <QueryView query={fees} onBack={leave} onRetry={cancel.retry} testID={`${testID}.fees`}>
        {() => (
          // One fact: what the customer pays, the store's reason for it under it, and Ubah beside.
          <FactGrid>
            <Fact
              label={tn('repair.cancel.fee')}
              value={charged === null ? '–' : formatMoney(charged)}
              wide
              action={
                feeText === null ? (
                  <TextButton
                    label={tn('repair.cancel.changeFee')}
                    accessibilityLabel={tn('repair.cancel.changeFeeLabel')}
                    onPress={() => setFeeText(groupedRupiah(String(standard ?? 0)))}
                    testID={`${testID}.changeFee`}
                  />
                ) : undefined
              }
              testID={`${testID}.feeAmount`}
            >
              <Text style={repairStyles.caption} testID={`${testID}.feeBasis`}>
                {cancel.feeBasis}
              </Text>
            </Fact>
          </FactGrid>
        )}
      </QueryView>
      {feeText === null ? null : (
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.cancel.feeInput')}
            value={feeText}
            onChangeText={(text) => {
              if (acceptsRupiahText(text)) setFeeText(groupedRupiah(text));
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            autoFocus
            testID={`${testID}.feeInput`}
          />
          {room === null ? null : (
            <Text style={repairStyles.caption} testID={`${testID}.limit`}>
              {tn('repair.hint.cancelLimit', { amount: formatMoney(room) })}
            </Text>
          )}
        </View>
      )}
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.cancel.reason')}
          value={reason}
          onChangeText={setReason}
          multiline
          testID={`${testID}.reason`}
        />
        {changed ? (
          <Text style={repairStyles.caption} testID={`${testID}.feeChangedHint`}>
            {tn('repair.cancel.feeChangedHint')}
          </Text>
        ) : null}
      </View>
    </FlowScreen>
  );
}

// ── undo a handover (owners) ──────────────────────────────────────────────────────────────────

/** Take back a handover recorded by mistake: the phone is in the store again. A reason is required. */
export function UndoHandoverStep({
  chrome,
  ticketId,
  stale,
  onDone,
  onAsked,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.undoHandover',
}: StepProps & {
  readonly onAsked: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, reason, setReason, complete, submit, asking, askedBecause, submitLabel } =
    useUndoHandover(ticketId, onDone, onAsked);
  const discard = useDiscardConfirm({
    dirty: stale === null && complete,
    onRegisterDiscardGuard,
    testID,
  });

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.undoHandover.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={submitLabel}
      primaryVariant={asking ? 'primary' : 'destructive'}
      onPrimary={submit}
      primaryDisabled={!complete}
      primaryHint={tn('repair.hint.reason')}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={[repairStyles.body, styles.consequence]} testID={`${testID}.explain`}>
        {tn('repair.undoHandover.explain')}
      </Text>
      {askedBecause === null ? null : (
        <Text style={[repairStyles.caption, styles.consequence]} testID={`${testID}.asks`}>
          {askedBecause}
        </Text>
      )}
      <TextInput
        label={tn('repair.undoHandover.reason')}
        value={reason}
        onChangeText={setReason}
        multiline
        testID={`${testID}.reason`}
      />
    </FlowScreen>
  );
}

// ── the promised day, and notes ───────────────────────────────────────────────────────────────

/** Another day for the phone, and telling the customer of it. */
export function ChangeReadyByStep({
  chrome,
  ticket,
  now,
  stale,
  onDone,
  onCancel,
  testID = 'repair.readyBy',
}: Omit<StepProps, 'ticketId' | 'onDone'> & {
  readonly ticket: TicketDetailRow;
  readonly now: () => number;
  readonly onDone: (moved: TicketDetailRow, tell: boolean) => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useChangeReadyBy(ticket, now, onDone);
  const only = !form.canTell;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.ticket.readyByTitle')}
      dirty={form.complete}
      onBack={onCancel}
      primaryLabel={only ? t('core.action.save') : tn('repair.ticket.saveAndTell')}
      onPrimary={() => form.save(!only)}
      primaryDisabled={!form.complete}
      primaryHint={tn('repair.hint.readyBy')}
      secondary={
        only
          ? undefined
          : {
              label: tn('repair.ticket.saveOnly'),
              onPress: () => form.save(false),
              disabled: !form.complete,
              testID: `${testID}.saveOnly`,
            }
      }
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {form.was === null ? null : (
        <Text style={[repairStyles.muted, styles.consequence]} testID={`${testID}.was`}>
          {form.was}
        </Text>
      )}
      <SegmentedControl
        options={form.options}
        value={form.picked}
        onChange={form.pick}
        testID={`${testID}.day`}
      />
    </FlowScreen>
  );
}

/** Asked after ringing the customer: did they answer? Leaving it records nothing. */
export function LogCallStep({
  chrome,
  ticketId,
  phone,
  stale,
  onDone,
  onCancel,
  testID = 'repair.logCall',
}: StepProps & {
  /** The number rung. */
  readonly phone: string;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useLogCall(ticketId, [phone], onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.call.title')}
      dirty={form.dirty}
      onBack={onCancel}
      primaryLabel={t('core.action.save')}
      onPrimary={form.submit}
      primaryDisabled={!form.complete}
      primaryHint={tn('repair.hint.call')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <SegmentedControl
        options={form.options}
        value={form.answered}
        onChange={form.setAnswered}
        testID={`${testID}.answered`}
      />
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.call.note')}
          value={form.note}
          onChangeText={form.setNote}
          multiline
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

/** A note for whoever works on the phone or meets its customer next. */
export function AddNoteStep({
  chrome,
  ticketId,
  stale,
  onDone,
  onCancel,
  testID = 'repair.addNote',
}: StepProps & { readonly testID?: string | undefined }): React.JSX.Element {
  const form = useAddNote(ticketId, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.action.addNote')}
      dirty={form.complete}
      onBack={onCancel}
      primaryLabel={t('core.action.save')}
      onPrimary={form.submit}
      primaryDisabled={!form.complete}
      primaryHint={tn('repair.hint.note')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <TextInput
        label={tn('repair.ticket.noteField')}
        value={form.note}
        onChangeText={form.setNote}
        multiline
        autoFocus
        testID={`${testID}.note`}
      />
    </FlowScreen>
  );
}

// ── repair elsewhere (Servis di luar) ─────────────────────────────────────────────────────────

/** The phone leaves for someone else to repair: who takes it, their number, and a photo of it. */
export function SendDeviceOutStep({
  chrome,
  ticketId,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.sendOut',
}: StepProps & { readonly testID?: string | undefined }): React.JSX.Element {
  const runtime = useRepairRuntime();
  const form = useSendDeviceOut(ticketId, onDone);
  const { runner, photo } = form;
  const discard = useDiscardConfirm({
    dirty: stale === null && form.dirty,
    onRegisterDiscardGuard,
    testID,
  });
  const takePhoto = (): void => {
    void runner
      .run(() => runtime.capturePhoto({ title: tn('repair.outside.photo') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) form.setPhoto(captured.mediaRef);
      });
  };
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.outside.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.outside.submit')}
      onPrimary={form.submit}
      primaryDisabled={form.missing !== null}
      primaryHint={form.missing ?? undefined}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      {form.places.length === 0 ? null : (
        <View style={styles.known}>
          <SegmentedControl
            options={form.places}
            value={form.place}
            onChange={form.setPlace}
            testID={`${testID}.place`}
          />
        </View>
      )}
      {form.place === 'store' ? (
        <View style={styles.known}>
          <AskedPart asked={form.asks === 'store'}>
            <Text style={styles.photoLabel}>{tn('repair.storeJob.which')}</Text>
            <ChipWrap testID={`${testID}.stores`}>
              {form.shops.map((shop, index) => (
                <ToggleChip
                  key={shop.id}
                  label={shop.name}
                  selected={form.store === shop.id}
                  onToggle={() => form.setStore(form.store === shop.id ? null : shop.id)}
                  testID={`${testID}.stores.${String(index)}`}
                />
              ))}
            </ChipWrap>
          </AskedPart>
        </View>
      ) : (
        <>
          {form.known.length === 0 ? null : (
            <View style={styles.known}>
              <Text style={styles.photoLabel}>{tn('repair.outside.known')}</Text>
              <ChipWrap testID={`${testID}.known`}>
                {form.known.map((who, index) => (
                  <ToggleChip
                    key={who.name}
                    label={who.name}
                    selected={form.to === who.name}
                    onToggle={() => form.pick(form.to === who.name ? null : who.name)}
                    testID={`${testID}.known.${String(index)}`}
                  />
                ))}
              </ChipWrap>
            </View>
          )}
          <AskedPart asked={form.asks === 'name'}>
            <TextInput
              label={tn('repair.outside.name')}
              value={form.to}
              onChangeText={form.setTo}
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={200}
              testID={`${testID}.name`}
            />
          </AskedPart>
          <View style={repairStyles.gap}>
            <AskedPart asked={form.asks === 'phone'}>
              <TextInput
                label={tn('repair.outside.phone')}
                value={form.phone}
                onChangeText={form.setPhone}
                keyboardType="phone-pad"
                errorMessage={form.phoneError}
                testID={`${testID}.phone`}
              />
            </AskedPart>
          </View>
        </>
      )}
      <View style={repairStyles.gap}>
        <AskedPart asked={form.asks === 'photo'}>
          <TileGrid testID={`${testID}.grid`}>
            <PhotoSlot
              label={tn('repair.outside.photo')}
              image={
                photo === null ? null : (
                  <PhotoThumb photo={capturedThumbnailRef(photo)} testID={`${testID}.photoThumb`} />
                )
              }
              actionLabel={tn(photo === null ? 'repair.photo.take' : 'repair.photo.retake')}
              onPress={takePhoto}
              testID={`${testID}.photo`}
            />
          </TileGrid>
        </AskedPart>
      </View>
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.outside.note')}
          placeholder={tn('repair.outside.noteHint')}
          value={form.note}
          onChangeText={form.setNote}
          multiline
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

/** The phone is back in the store, with what whoever had it said of it. */
export function TakeDeviceBackStep({
  chrome,
  ticketId,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  from,
  storeJob,
  testID = 'repair.takeBack',
}: StepProps & {
  /** The repair by another of the business's stores it comes back from; null for anyone else. */
  readonly storeJob: StoreJobOut | null;
  /** Which phone and from whom (`outsideFrom`); null while the servisan is not read. */
  readonly from: string | null;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, cost, missing, bill, note, setNote, dirty, submit } = useTakeDeviceBack(
    ticketId,
    storeJob,
    onDone,
  );
  const discard = useDiscardConfirm({
    dirty: stale === null && dirty,
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.outside.backTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.outside.backSubmit')}
      onPrimary={submit}
      primaryDisabled={missing !== null}
      primaryHint={missing ?? undefined}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      {from === null ? null : (
        <Text style={styles.from} testID={`${testID}.from`}>
          {from}
        </Text>
      )}
      <Text style={[repairStyles.muted, styles.consequence]} testID={`${testID}.explain`}>
        {tn('repair.outside.backExplain')}
      </Text>
      <Text style={styles.photoLabel}>{tn('repair.outside.cost.title')}</Text>
      {bill === null ? (
        <OutsidePriceField form={cost} testID={`${testID}.cost`} />
      ) : (
        <View style={styles.bill} testID={`${testID}.bill`}>
          {bill.amount === null ? null : <Text style={styles.billAmount}>{bill.amount}</Text>}
          <Text style={repairStyles.muted}>{bill.note}</Text>
        </View>
      )}
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.outside.backNote')}
          value={note}
          onChangeText={setNote}
          multiline
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

/** Whether the outside technician asks anything for the repair, and how much. */
function OutsidePriceField({
  form,
  testID,
}: {
  readonly form: OutsidePriceForm;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      <SegmentedControl
        options={form.choices}
        value={form.choice}
        onChange={form.setChoice}
        testID={`${testID}.choice`}
      />
      {form.choice === 'asks' ? (
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.outside.costAmount')}
            prefix={tn('repair.desk.currency')}
            value={form.text}
            onChangeText={(text) => {
              if (acceptsRupiahText(text)) form.setText(groupedRupiah(text));
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            autoFocus
            testID={`${testID}.amount`}
          />
        </View>
      ) : null}
    </>
  );
}

/** What an outside technician asks for one repair, filled in after the phone came back. */
export function OutsidePriceStep({
  chrome,
  ticketId,
  job,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.outsidePrice',
}: StepProps & {
  readonly job: OutsideJob;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, form, dirty, submit } = usePriceOutsideJob(ticketId, job, onDone);
  const discard = useDiscardConfirm({
    dirty: stale === null && dirty,
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.outside.cost.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.outside.costSave')}
      onPrimary={submit}
      primaryDisabled={form.missing !== null}
      primaryHint={form.missing ?? undefined}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.from}>{job.technician}</Text>
      <OutsidePriceField form={form} testID={`${testID}.cost`} />
    </FlowScreen>
  );
}

// ── Lepas HP (owners) ─────────────────────────────────────────────────────────────────────────

/** Let go of a finished phone nobody collected: why, and a photo of it. Final, so it says so. */
export function ReleaseDeviceStep({
  chrome,
  ticketId,
  waited,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.release',
}: StepProps & {
  /** Whole days the phone waited uncollected; null when its customer gives it to the shop. */
  readonly waited: number | null;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const givenUp = waited === null;
  const release = useReleaseDevice(ticketId, givenUp, onDone);
  const { runner, reason, setReason, photo, setPhoto, signature, complete, submit } = release;
  const discard = useDiscardConfirm({
    dirty: stale === null && release.dirty,
    onRegisterDiscardGuard,
    testID,
  });
  const takePhoto = (): void => {
    void runner
      .run(() => runtime.capturePhoto({ title: tn('repair.release.photo') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) setPhoto(captured.mediaRef);
      });
  };
  const sign = (): void => {
    void runner
      .run(() => runtime.captureSignature({ title: tn('repair.handover.signature') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) release.setSignature(captured.mediaRef);
      });
  };

  return (
    <FlowScreen
      chrome={chrome}
      title={tn(givenUp ? 'repair.action.giveToShop' : 'repair.release.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn(givenUp ? 'repair.release.givenAction' : 'repair.action.release')}
      primaryVariant="destructive"
      onPrimary={submit}
      primaryDisabled={!complete}
      primaryHint={release.missing ?? undefined}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={[repairStyles.body, styles.consequence]} testID={`${testID}.explain`}>
        {waited === null
          ? tn('repair.release.givenExplain')
          : tn('repair.release.explain', { days: waited })}
      </Text>
      {givenUp ? null : (
        <AskedPart asked={release.asks === 'reason'}>
          <TextInput
            label={tn('repair.release.reason')}
            placeholder={tn('repair.release.reasonHint')}
            value={reason}
            onChangeText={setReason}
            multiline
            testID={`${testID}.reason`}
          />
        </AskedPart>
      )}
      <View style={repairStyles.gap}>
        <AskedPart asked={release.asks === 'photo' || release.asks === 'signature'}>
          <TileGrid testID={`${testID}.grid`}>
            <PhotoSlot
              label={tn('repair.release.photo')}
              image={
                photo === null ? null : (
                  <PhotoThumb photo={capturedThumbnailRef(photo)} testID={`${testID}.photoThumb`} />
                )
              }
              actionLabel={tn(photo === null ? 'repair.photo.take' : 'repair.photo.retake')}
              onPress={takePhoto}
              testID={`${testID}.photo`}
            />
            {givenUp ? (
              <PhotoSlot
                label={tn('repair.handover.signature')}
                emptyIcon="signature"
                image={
                  signature === null ? null : (
                    <PhotoThumb
                      photo={capturedThumbnailRef(signature)}
                      testID={`${testID}.signatureThumb`}
                    />
                  )
                }
                actionLabel={tn(
                  signature === null ? 'repair.handover.sign' : 'repair.handover.signAgain',
                )}
                onPress={sign}
                testID={`${testID}.signature`}
              />
            ) : null}
          </TileGrid>
        </AskedPart>
      </View>
    </FlowScreen>
  );
}

// ── HP hilang (owners) ────────────────────────────────────────────────────────────────────────

/** Close a servisan whose phone is gone: why, and how the customer was settled. Final, so it says so. */
export function MarkLostStep({
  chrome,
  ticketId,
  facts,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.lost',
}: StepProps & {
  readonly facts: LostFacts;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const lost = useMarkLost(ticketId, facts, onDone);
  const { runner, reason, setReason, settlement, setSettlement, complete, submit } = lost;
  const discard = useDiscardConfirm({
    dirty: stale === null && lost.dirty,
    onRegisterDiscardGuard,
    testID,
  });

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.lost.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.lost.submit')}
      primaryVariant="destructive"
      onPrimary={submit}
      primaryDisabled={!complete}
      primaryHint={tn('repair.hint.reason')}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      {lost.outside === null ? null : (
        <View style={styles.partsOut}>
          <Banner variant="warning" message={lost.outside} testID={`${testID}.outside`} />
        </View>
      )}
      <Text style={[repairStyles.body, styles.consequence]} testID={`${testID}.explain`}>
        {tn('repair.lost.explain')}
      </Text>
      <TextInput
        label={tn('repair.lost.reason')}
        placeholder={tn('repair.lost.reasonHint')}
        value={reason}
        onChangeText={setReason}
        multiline
        testID={`${testID}.reason`}
      />
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.lost.settlement')}
          placeholder={tn('repair.lost.settlementHint')}
          value={settlement}
          onChangeText={setSettlement}
          multiline
          testID={`${testID}.settlement`}
        />
        {lost.owed === null ? null : (
          <Text style={repairStyles.caption} testID={`${testID}.downPayment`}>
            {lost.owed}
          </Text>
        )}
      </View>
    </FlowScreen>
  );
}

// ── Buka lagi (owners) ────────────────────────────────────────────────────────────────────────

/**
 * Take a cancel back, with why: the bill it removes and the status it returns to. Not destructive,
 * so the answer is a plain primary.
 */
export function ReopenCancelledStep({
  chrome,
  ticket,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.reopenCancelled',
}: Omit<StepProps, 'ticketId'> & {
  readonly ticket: TicketDetailRow;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, explain, reason, setReason, complete, submit } = useReopenCancelled(
    ticket,
    onDone,
  );
  const discard = useDiscardConfirm({
    dirty: stale === null && complete,
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.reopen.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={tn('repair.action.reopenCancelled')}
      onPrimary={submit}
      primaryDisabled={!complete}
      primaryHint={tn('repair.hint.reason')}
      overlay={discard.overlay}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={[repairStyles.body, styles.consequence]} testID={`${testID}.explain`}>
        {explain}
      </Text>
      <TextInput
        label={tn('repair.reopen.reason')}
        value={reason}
        onChangeText={setReason}
        multiline
        testID={`${testID}.reason`}
      />
    </FlowScreen>
  );
}

// ── a cancelled servisan's fee (owners) ───────────────────────────────────────────────────────

/**
 * Change what a cancelled servisan costs, before or after pickup, with the reason on record. What
 * the customer owes follows the new fee; `paid` is what they paid so far, so the owner sees what a
 * fee charges or leaves to give back.
 */
export function ChangeCancelFeeStep({
  chrome,
  stale,
  ticket,
  current,
  paid,
  onDone,
  onAsked,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.cancelFee',
}: StepProps & {
  readonly ticket: CancelFeeTicket;
  readonly current: number;
  readonly paid: number;
  /** A manager beyond their limit asked an owner instead. */
  readonly onAsked: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [feeText, setFeeText] = useState(groupedRupiah(String(current)));
  const [reason, setReason] = useState('');
  const form = useChangeCancelFee(
    { ticket, current, paid },
    { fee: parseRupiah(feeText), reason },
    { onDone, onAsked },
  );
  const discard = useDiscardConfirm({
    dirty: stale === null && form.dirty,
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={endFeeLabel(ticket)}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={form.submitLabel}
      onPrimary={form.submit}
      primaryDisabled={!form.complete}
      primaryHint={form.hint}
      overlay={discard.overlay}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={[repairStyles.body, styles.consequence]} testID={`${testID}.explain`}>
        {form.explain}
      </Text>
      {form.askedBecause === null ? null : (
        <Text style={[repairStyles.caption, styles.consequence]} testID={`${testID}.asks`}>
          {form.askedBecause}
        </Text>
      )}
      <TextInput
        label={tn('repair.cancelFee.input')}
        prefix={tn('repair.desk.currency')}
        value={feeText}
        onChangeText={(text) => {
          if (acceptsRupiahText(text)) setFeeText(groupedRupiah(text));
        }}
        keyboardType="number-pad"
        selectTextOnFocus
        autoFocus
        testID={`${testID}.feeInput`}
      />
      {form.refund === null ? null : (
        <Text style={[repairStyles.caption, styles.refund]} testID={`${testID}.refund`}>
          {form.refund}
        </Text>
      )}
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.cancelFee.reason')}
          value={reason}
          onChangeText={setReason}
          multiline
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

// ── down payment ──────────────────────────────────────────────────────────────────────────────

/** What is missing is the amount itself, or that it does not fit. */
const AMOUNT_GAPS: readonly DownPaymentGap[] = ['aboveTotal', 'amount', 'correctAmount', 'same'];

/**
 * Record a down payment taken after intake, or (owners) change one already recorded, with the
 * reason on record. `total` is what the customer owes, so the step can say what is left.
 */
export function DownPaymentStep({
  chrome,
  ticketId,
  ticketNumber,
  stale,
  customerId,
  mode,
  current,
  total,
  onDone,
  onAsked,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.downPayment',
}: StepProps & {
  readonly ticketNumber: string | null;
  readonly customerId: string | null;
  readonly mode: DownPaymentMode;
  /** The down payment recorded now; null when none is. */
  readonly current: number | null;
  readonly total: number;
  /** A fix beyond this person was asked of an owner instead. */
  readonly onAsked: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  // Empty even when correcting: the recorded amount is shown above, and the step asks for a new one.
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState('');
  const form = useDownPaymentForm(
    { ticketId, ticketNumber, customerId, mode, current, total },
    { typed: parseRupiah(amountText), reason },
    { onDone, onAsked },
  );
  const { correcting, qris } = form;
  // A DP just paid by QR closes the step by itself; it is not out of date.
  const outdated = form.paid ? null : stale;
  const discard = useDiscardConfirm({
    dirty: outdated === null && (amountText !== '' || reason.trim() !== ''),
    onRegisterDiscardGuard: useQrStepBack(onRegisterDiscardGuard, qris.open !== null, qris.close),
    testID,
  });

  if (qris.open !== null && form.qrisPort !== undefined) {
    return (
      <QrisStep
        chrome={chrome}
        open={qris.open}
        port={form.qrisPort}
        canSimulate={form.canSimulate}
        onPaid={qris.paid}
        onRenew={qris.renew}
        onTakeByHand={qris.takeByHand}
        onCancel={qris.cancelOpen}
        onClose={qris.close}
        testID={`${testID}.qris`}
      />
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={form.title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={form.submitLabel}
      onPrimary={form.submit}
      overlay={discard.overlay}
      primaryDisabled={!form.complete}
      primaryHint={form.gapHint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={outdated}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {mode !== 'record' && current !== null ? (
        <View style={styles.proposal} testID={`${testID}.current`}>
          <Text style={styles.feeLabel}>{tn('repair.downPayment.current')}</Text>
          <Text style={styles.proposalAmount}>{formatMoney(current)}</Text>
        </View>
      ) : null}
      <View style={mode === 'record' ? undefined : repairStyles.gap}>
        <AskedPart asked={form.gap !== null && AMOUNT_GAPS.includes(form.gap)}>
          <TextInput
            label={tn(DOWN_PAYMENT_AMOUNT_KEY[mode])}
            prefix={tn('repair.desk.currency')}
            value={amountText}
            onChangeText={(text) => {
              if (acceptsRupiahText(text)) setAmountText(groupedRupiah(text));
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            autoFocus
            errorMessage={form.amountError}
            testID={`${testID}.amount`}
          />
        </AskedPart>
        <Text style={repairStyles.caption} testID={`${testID}.total`}>
          {tn('repair.downPayment.ofTotal', { amount: formatMoney(total) })}
          {correcting ? `. ${tn('repair.downPayment.removeHint')}` : ''}
        </Text>
      </View>
      {form.asksMethod ? (
        <View style={[repairStyles.gap, styles.method]}>
          <QrisNotes qris={qris} testID={testID} />
          <AskedPart
            asked={form.gap === 'method' || form.gap === 'deposit' || form.gap === 'reference'}
          >
            <PaymentMethodField
              accounts={form.accounts}
              deposit={form.deposit}
              account={form.method.account}
              reference={form.method.reference}
              onChange={form.setMethod}
              byQr={form.byQr}
              note={form.methodNote}
              testID={`${testID}.method`}
            />
          </AskedPart>
          {form.useQr === null ? null : (
            <View style={styles.useQr}>
              <TextButton
                label={tm('money.qris.useQr')}
                onPress={form.useQr}
                testID={`${testID}.useQr`}
              />
            </View>
          )}
          {form.changeLine === null ? null : (
            <Text style={repairStyles.caption} testID={`${testID}.change`}>
              {form.changeLine}
            </Text>
          )}
        </View>
      ) : null}
      {form.wrongPayment === null ? null : (
        <View style={[repairStyles.gap, styles.method]}>
          <AskedPart asked={form.gap === 'wrongPayment' || form.gap === 'wrongPaymentShort'}>
            <Text style={styles.feeLabel}>{form.wrongPayment.label}</Text>
            <SegmentedControl
              options={form.wrongPayment.options}
              value={form.wrongPayment.value}
              onChange={form.wrongPayment.onChange}
              testID={`${testID}.wrongPayment`}
            />
          </AskedPart>
          {form.changeLine === null ? null : (
            <Text style={repairStyles.caption} testID={`${testID}.change`}>
              {form.changeLine}
            </Text>
          )}
        </View>
      )}
      {correcting ? (
        <View style={repairStyles.gap}>
          <AskedPart asked={form.gap === 'reason'}>
            <TextInput
              label={tn('repair.downPayment.reason')}
              value={reason}
              onChangeText={setReason}
              multiline
              testID={`${testID}.reason`}
            />
          </AskedPart>
          {form.limitLine === null ? null : (
            <Text style={repairStyles.caption} testID={`${testID}.limit`}>
              {form.limitLine}
            </Text>
          )}
          {form.withEarlierLine === null ? null : (
            <Text style={repairStyles.caption} testID={`${testID}.withEarlier`}>
              {form.withEarlierLine}
            </Text>
          )}
          {form.askedBecause === null ? null : (
            <Text style={repairStyles.caption} testID={`${testID}.asks`}>
              {form.askedBecause}
            </Text>
          )}
        </View>
      ) : null}
    </FlowScreen>
  );
}

// ── repair types ──────────────────────────────────────────────────────────────────────────────

/**
 * What is being repaired, changed once the diagnosis shows it: the store's types as chips, with the
 * ones the servisan has picked. Saving with none picked is allowed: the counter may not know yet.
 */
export function RepairTypesStep({
  chrome,
  ticketId,
  stale,
  current,
  onDone,
  onSkip,
  onCancel,
  testID = 'repair.repairTypes',
}: StepProps & {
  readonly current: TicketDetailRow['repairTypes'];
  /** Asked before Selesai or the handover: goes on to it with none picked. */
  readonly onSkip?: (() => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const {
    runner,
    settings,
    choices,
    picked,
    setPicked,
    questions,
    grades,
    pickGrade,
    changed,
    gradeError,
    submit,
    skip,
    saveLabel,
    hint,
  } = useRepairTypesPick({ ticketId, current }, { onDone, onUnchanged: onCancel, onSkip });
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.repairTypes.title')}
      dirty={changed}
      onBack={onCancel}
      primaryLabel={saveLabel}
      onPrimary={submit}
      primaryDisabled={hint !== null}
      primaryHint={hint ?? undefined}
      secondary={
        skip === null
          ? undefined
          : { label: tn('repair.repairTypes.skip'), onPress: skip, testID: `${testID}.skip` }
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <QueryView
        query={settings}
        onBack={onCancel}
        onRetry={() => undefined}
        testID={`${testID}.options`}
      >
        {() => (
          <View>
            <ChipWrap testID={`${testID}.chips`}>
              {choices.map((option) => (
                <ToggleChip
                  key={option.id}
                  label={optionLabel('repairTypes', option)}
                  selected={picked.includes(option.id)}
                  onToggle={() => setPicked((ids) => toggled(ids, option.id))}
                  testID={`${testID}.type.${option.id}`}
                />
              ))}
            </ChipWrap>
            <GradePicker
              questions={questions}
              picks={grades}
              onPick={pickGrade}
              error={gradeError ? tn('repair.problem.grade') : undefined}
              testID={`${testID}.grade`}
            />
            <Text style={[repairStyles.caption, repairStyles.gap]}>
              {tn('repair.warranty.fromPickup')}
            </Text>
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** Why a finished claim's phone came back, put right by an owner or Manajer. */
export function ClaimReasonStep({
  chrome,
  ticketId,
  claimOf,
  current,
  stale,
  onDone,
  onCancel,
  testID = 'repair.claimReason',
}: StepProps & {
  readonly claimOf: string | null;
  readonly current: ClaimReason | null;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, pick, submit } = useChangeClaimReason(
    { ticketId, claimOf, current },
    { onDone, onUnchanged: onCancel },
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.claimReason.title')}
      dirty={pick.dirty}
      onBack={onCancel}
      primaryLabel={tn('repair.claimReason.save')}
      onPrimary={submit}
      primaryDisabled={pick.missing !== null}
      primaryHint={pick.missing ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <ClaimReasonPicker pick={pick} testID={`${testID}.pick`} />
    </FlowScreen>
  );
}

// ── assign ────────────────────────────────────────────────────────────────────────────────────

export function AssignStep({
  chrome,
  ticketId,
  stale,
  currentTechnicianId,
  repairTypes,
  now,
  onDone,
  onCancel,
  testID = 'repair.assign',
}: StepProps & {
  readonly currentTechnicianId: string | null;
  /** The servisan's repair types, by id: who takes them is shown first. */
  readonly repairTypes: readonly string[];
  /** The screen's clock: who is at work today. */
  readonly now: number;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, technicians, retry, assign } = useAssignTechnician(
    { ticketId, currentTechnicianId, repairTypes, now },
    onDone,
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={tn(currentTechnicianId === null ? 'repair.action.assign' : 'repair.action.reassign')}
      dirty={false}
      onBack={onCancel}
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <TechnicianRows
        technicians={technicians}
        currentTechnicianId={currentTechnicianId}
        onBack={onCancel}
        onRetry={retry}
        onPick={(tech) => assign(tech.id)}
        testID={testID}
      />
    </FlowScreen>
  );
}

/** Several ticked servisan from the board to one technician, each its own change. */
export function AssignManyStep({
  chrome,
  tickets,
  now,
  onDone,
  onCancel,
  testID = 'repair.assignMany',
}: {
  readonly chrome: RepairChrome;
  readonly tickets: readonly BulkRow[];
  /** The screen's clock: who is at work today. */
  readonly now: number;
  readonly onDone: (outcome: BulkOutcome) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { bulk, technicians, retry, assign } = useAssignMany(tickets, now, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.bulk.assignTitle', { count: tickets.length })}
      dirty={false}
      onBack={onCancel}
      busy={bulk.busy}
      // A refused servisan is said on the board, row by row, never here.
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <TechnicianRows
        technicians={technicians}
        currentTechnicianId={null}
        onBack={onCancel}
        onRetry={retry}
        onPick={assign}
        testID={testID}
      />
    </FlowScreen>
  );
}

/** Each technician with how many repairs they hold, the current one ticked. */
function TechnicianRows({
  technicians,
  currentTechnicianId,
  onBack,
  onRetry,
  onPick,
  testID,
}: {
  readonly technicians: ReturnType<typeof useAssignMany>['technicians'];
  readonly currentTechnicianId: string | null;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly onPick: (technician: { readonly id: string; readonly name: string }) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <QueryView query={technicians} onBack={onBack} onRetry={onRetry} testID={`${testID}.list`}>
      {(rows) =>
        rows.length === 0 ? (
          <Text style={repairStyles.muted} testID={`${testID}.none`}>
            {tn('repair.assign.none')}
          </Text>
        ) : (
          <Rows>
            {rows.map((tech) => (
              <ListRow
                key={tech.id}
                primaryText={tech.name}
                secondaryText={technicianFacts(tech)}
                // The one the counter is shown first; nothing is given out by itself.
                secondaryAside={
                  tech.suggested ? (
                    <Chip
                      icon="success"
                      tone="success"
                      label={tn('repair.assign.suggested')}
                      testID={`${testID}.suggested`}
                    />
                  ) : null
                }
                trailing={
                  tech.id === currentTechnicianId ? (
                    <Icon name="check" size={size.iconInline} color={color.success} />
                  ) : undefined
                }
                onPress={() => onPick(tech)}
                testID={`${testID}.row.${tech.id}`}
              />
            ))}
          </Rows>
        )
      }
    </QueryView>
  );
}

// ── price changes ─────────────────────────────────────────────────────────────────────────────

export { PRICE_KINDS, type PriceKind } from '../flows.js';

/**
 * The kinds this user may add: a discount lowers the price, so only owners see it, unless the
 * user may ask one (`askable`).
 */
/**
 * A new price line after intake. The cashier changes the price directly, answering whether the
 * customer agreed as the save itself (as on a proposal, so it cannot be skipped by not noticing a
 * toggle); a technician only proposes it for the cashier to decide. A discount the cashier may not
 * give (or not that large) goes to an owner instead (`onAsked`), and asks the customer once it is
 * approved.
 */
export function PriceChangeStep({
  chrome,
  ticketId,
  stale,
  mode,
  discounted,
  total,
  onDone,
  onAsked,
  onReduce,
  onCorrect = null,
  onOffer = null,
  onCancel,
  onRegisterDiscardGuard,
  testID = `repair.price.${mode}`,
}: Omit<StepProps, 'onDone'> & {
  readonly onDone: (said: PriceChangeDone) => void;
  readonly mode: 'change' | 'propose';
  /** What the discounts already on the servisan take off; a limit counts them too. */
  readonly discounted: number;
  /** The agreed total now, which the line is added to. */
  readonly total: number;
  /** Set where a discount may be asked of an owner (changing the price, not proposing it). */
  readonly onAsked?: (() => void) | undefined;
  /** Opens "Kurangi tagihan" for this servisan, offered when the new total is below its bill. */
  readonly onReduce?: ((amount: number) => void) | undefined;
  /** Opens the correction of a price already on it instead; null with none to put right. */
  readonly onCorrect?: (() => void) | null;
  /** Opens the offer of a few prices to pick from; null once the servisan has a price. */
  readonly onOffer?: (() => void) | null;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [kind, setKind] = useState<PriceKind>('part');
  const [description, setDescription] = useState('');
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState('');
  const amount = parseRupiah(amountText);
  const bleed = useBleed();
  const form = usePriceChange(
    { ticketId, mode, discounted, total },
    { kind, description, amount, reason },
    { onDone, onAsked, onReduce },
  );
  const discard = useDiscardConfirm({
    dirty:
      stale === null && (description.trim() !== '' || amountText !== '' || reason.trim() !== ''),
    onRegisterDiscardGuard,
    testID,
  });

  // Rarely needed, so it comes after the list's own prices, or after the form where it has none.
  const offerLink =
    onOffer === null ? null : (
      <View style={styles.correctAsk}>
        <TextButton
          label={tn('repair.price.choicesAsk')}
          onPress={() => discard.requestLeave(onOffer)}
          testID={`${testID}.offer`}
        />
      </View>
    );
  return (
    <FlowScreen
      chrome={chrome}
      title={form.title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      // Agreement often comes later, by phone: the header's help says "Belum" is not a dead end,
      // without a hint row under the form (design guide §4).
      help={
        mode === 'change' && form.belowBillLine === null && form.small === null
          ? tn('repair.price.waitsHint')
          : undefined
      }
      question={form.small?.text ?? (form.deciding ? tn('repair.price.alreadyAgreed') : undefined)}
      // Below a charged bill, the way on is lowering the bill itself.
      primaryLabel={
        form.reduce !== null
          ? form.reduceLabel
          : form.small !== null
            ? form.small.keepLabel
            : form.deciding
              ? tn('repair.action.agreedYes')
              : form.sendLabel
      }
      onPrimary={form.reduce ?? form.small?.keep ?? (() => form.submit(true))}
      secondary={
        form.small !== null
          ? {
              label: t('core.action.back'),
              onPress: form.small.back,
              testID: `${testID}.small.back`,
            }
          : form.deciding
            ? {
                label: tn('repair.action.applyUnconfirmed'),
                onPress: () => form.submit(false),
                disabled: !form.complete,
                testID: `${testID}.unconfirmed`,
              }
            : undefined
      }
      primaryDisabled={form.reduce === null && !form.complete}
      primaryHint={form.hint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {onCorrect === null ? null : (
        <View style={styles.correctAsk}>
          <TextButton
            label={tn('repair.price.correctAsk')}
            onPress={() => discard.requestLeave(onCorrect)}
            testID={`${testID}.correct`}
          />
        </View>
      )}
      {form.listed.length === 0 ? null : (
        // Checked at Rp 0, its first price comes from the list: one tap fills the line.
        <View style={styles.listedSection}>
          <Section title={tn('repair.price.fromList')} testID={`${testID}.listed`}>
            <Rows style={bleedMargins(bleed)}>
              {form.listed.map((line) => (
                <ListRow
                  key={line.key}
                  primaryText={line.description}
                  trailing={<Text style={styles.listedAmount}>{formatMoney(line.amount)}</Text>}
                  bleed={bleed}
                  onPress={() => {
                    setKind(line.kind);
                    setDescription(line.description);
                    setAmountText(groupedRupiah(String(line.amount)));
                  }}
                  testID={`${testID}.listed.${line.key}`}
                />
              ))}
            </Rows>
          </Section>
        </View>
      )}
      {form.listed.length === 0 ? null : offerLink}
      {form.lastPaid === null ? null : (
        <LastPaidNote fact={form.lastPaid} testID={`${testID}.lastPaid`} />
      )}
      <SegmentedControl
        options={form.kinds.map((value) => ({ value, label: tn(PRICE_KIND_KEY[value]) }))}
        value={kind}
        onChange={setKind}
        size="compact"
        testID={`${testID}.kind`}
      />
      <View style={repairStyles.gap}>
        <AskedPart asked={form.asks === 'description'}>
          <TextInput
            label={tn('repair.price.description')}
            value={description}
            onChangeText={setDescription}
            testID={`${testID}.description`}
          />
        </AskedPart>
      </View>
      <View style={repairStyles.gap}>
        <AskedPart asked={form.asks === 'amount'}>
          <TextInput
            label={form.amountLabel}
            prefix={tn('repair.desk.currency')}
            value={amountText}
            onChangeText={(text) => {
              if (acceptsRupiahText(text)) setAmountText(groupedRupiah(text));
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            testID={`${testID}.amount`}
          />
        </AskedPart>
        {form.totalLine === null ? null : (
          <Text style={styles.newTotal} testID={`${testID}.newTotal`}>
            {form.totalLine}
          </Text>
        )}
        {form.limitLine === null ? null : (
          <Text style={repairStyles.caption} testID={`${testID}.discountLimit`}>
            {form.limitLine}
          </Text>
        )}
        {form.belowBillLine !== null ? (
          <Text style={styles.belowBill} testID={`${testID}.belowBill`}>
            {form.belowBillLine}
          </Text>
        ) : form.billLine === null ? null : (
          <Text style={repairStyles.caption} testID={`${testID}.billed`}>
            {form.billLine}
          </Text>
        )}
      </View>
      <View style={repairStyles.gap}>
        <AskedPart asked={form.asks === 'reason'}>
          <TextInput
            label={tn('repair.price.reason')}
            value={reason}
            onChangeText={setReason}
            multiline
            testID={`${testID}.reason`}
          />
        </AskedPart>
      </View>
      {form.askedBecause === null ? null : (
        <Text style={[repairStyles.caption, repairStyles.gap]} testID={`${testID}.asks`}>
          {form.askedBecause}
        </Text>
      )}
      {form.listed.length === 0 ? offerLink : null}
    </FlowScreen>
  );
}

/** Which of a servisan's prices was typed wrong (Harga salah ketik?). */
export function PriceToCorrectStep({
  chrome,
  stale,
  lines,
  onPick,
  onCancel,
  testID = 'repair.price.pick',
}: Pick<StepProps, 'chrome' | 'stale' | 'onCancel'> & {
  readonly lines: readonly QuoteLineRow[];
  readonly onPick: (line: QuoteLineRow) => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const bleed = useBleed();
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.price.correctPick')}
      dirty={false}
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      stale={stale}
      testID={testID}
    >
      <Rows style={bleedMargins(bleed)}>
        {lines.map((line) => (
          <ListRow
            key={line.id}
            primaryText={line.description}
            trailing={<Text style={styles.listedAmount}>{formatMoney(line.amount)}</Text>}
            bleed={bleed}
            onPress={() => onPick(line)}
            testID={`${testID}.${line.id}`}
          />
        ))}
      </Rows>
    </FlowScreen>
  );
}

/** A mistyped price put right on its own line; the history keeps what it was. */
export function PriceCorrectionStep({
  chrome,
  ticketId,
  stale,
  line,
  discounted,
  total,
  onDone,
  onAsked,
  onReduce,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.price.correct',
}: StepProps & {
  /** The price as it read when the step opened. */
  readonly line: QuoteLineRow;
  /** What the price drops already on the servisan take off; a limit counts them too. */
  readonly discounted: number;
  readonly total: number;
  /** A lower price beyond this person asked an owner instead. */
  readonly onAsked: () => void;
  readonly onReduce: (amount: number) => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState(() => tn('repair.price.correctReason'));
  const form = usePriceCorrection(
    { ticketId, line, discounted, total },
    { amount: parseRupiah(amountText), reason },
    { onDone, onAsked, onReduce },
  );
  const discard = useDiscardConfirm({
    dirty: stale === null && form.dirty,
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.price.correctTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      question={form.small?.text}
      primaryLabel={
        form.reduce !== null ? form.reduceLabel : (form.small?.keepLabel ?? form.submitLabel)
      }
      onPrimary={form.reduce ?? form.small?.keep ?? form.submit}
      secondary={
        form.small === null
          ? undefined
          : {
              label: t('core.action.back'),
              onPress: form.small.back,
              testID: `${testID}.small.back`,
            }
      }
      primaryDisabled={form.reduce === null && !form.complete}
      primaryHint={form.hint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={[repairStyles.row, styles.correctLine]} testID={`${testID}.line`}>
        <Text style={[repairStyles.body, repairStyles.rowText]}>{line.description}</Text>
        <Text style={repairStyles.body}>{formatMoney(line.amount)}</Text>
      </View>
      <TextInput
        label={tn('repair.price.correctAmount')}
        prefix={tn('repair.desk.currency')}
        value={amountText}
        onChangeText={(text) => {
          if (acceptsRupiahText(text)) setAmountText(groupedRupiah(text));
        }}
        keyboardType="number-pad"
        testID={`${testID}.amount`}
      />
      {form.totalLine === null ? null : (
        <Text style={styles.newTotal} testID={`${testID}.newTotal`}>
          {form.totalLine}
        </Text>
      )}
      {form.note === null ? null : (
        <Text style={repairStyles.caption} testID={`${testID}.note`}>
          {form.note}
        </Text>
      )}
      {form.belowBillLine === null ? null : (
        <Text style={styles.belowBill} testID={`${testID}.belowBill`}>
          {form.belowBillLine}
        </Text>
      )}
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.price.reason')}
          value={reason}
          onChangeText={setReason}
          multiline
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

/**
 * The counter decides a waiting price change, a technician's proposal or its own, with the
 * customer's answer as the choice itself: agreed and applied, or declined. A change never counts
 * without the customer's yes.
 */
export function ProposalStep({
  chrome,
  ticketId,
  stale,
  line,
  total,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.proposal',
}: StepProps & {
  readonly line: QuoteLineRow;
  /** The agreed total now, so the change reads as what the customer will pay. */
  readonly total: number;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [note, setNote] = useState('');
  const { runner, small, mayApply, decide } = useDecideProposal({ ticketId, line }, note, onDone);
  const discard = useDiscardConfirm({
    dirty: stale === null && note.trim() !== '',
    onRegisterDiscardGuard,
    testID,
  });

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.price.proposalTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      question={small?.text ?? tn('repair.price.customerAgrees')}
      primaryLabel={small?.keepLabel ?? tn('repair.action.agreeApply')}
      onPrimary={small?.keep ?? (() => decide('agreed'))}
      primaryDisabled={!mayApply}
      primaryHint={mayApply ? undefined : tn('repair.hint.discountOwner')}
      secondary={
        small === null
          ? {
              label: tn('repair.action.declinePrice'),
              onPress: () => decide('declined'),
              testID: `${testID}.decline`,
            }
          : {
              label: t('core.action.back'),
              onPress: small.back,
              testID: `${testID}.small.back`,
            }
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      stale={stale}
      onClearError={runner.clearError}
      testID={testID}
    >
      <View style={styles.proposal}>
        <CoachedView testID={`${testID}.price`}>
          <Text style={repairStyles.caption}>{tn(PRICE_KIND_KEY[line.kind])}</Text>
          <Text style={styles.proposalDescription}>{line.description}</Text>
          <Text style={styles.proposalAmount} testID={`${testID}.amount`}>
            {formatMoney(line.amount)}
          </Text>
          {/* An extra zero shows here, where the customer hears it: 1.500.000 → 3.500.000. */}
          <Text style={repairStyles.body} testID={`${testID}.newTotal`}>
            {tn('repair.price.newTotal', {
              from: formatMoney(total),
              to: formatMoney(total + line.amount),
            })}
          </Text>
        </CoachedView>
        {line.reason === null ? null : (
          <>
            <Text style={styles.proposalLabel}>{tn('repair.price.changeReason')}</Text>
            <Text style={styles.proposalReason}>{line.reason}</Text>
          </>
        )}
      </View>
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.price.decisionNote')}
          value={note}
          onChangeText={setNote}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

/** Two or three prices for the customer to pick from, a grade to a row or each named by hand. */
export function OfferPricesStep({
  chrome,
  ticketId,
  stale,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'repair.offerPrices',
}: StepProps & { readonly testID?: string | undefined }): React.JSX.Element {
  const form = useOfferPrices(ticketId, onDone);
  const discard = useDiscardConfirm({
    dirty: stale === null && form.dirty,
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.price.choicesTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      question={form.small?.text}
      primaryLabel={form.small?.keepLabel ?? tn('repair.action.saveChoices')}
      onPrimary={form.small?.keep ?? form.submit}
      primaryDisabled={!form.complete}
      primaryHint={form.hint ?? undefined}
      secondary={
        form.small === null
          ? undefined
          : {
              label: t('core.action.back'),
              onPress: form.small.back,
              testID: `${testID}.small.back`,
            }
      }
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {form.title === null ? null : <Text style={styles.offerTitle}>{form.title}</Text>}
      <Text style={[repairStyles.muted, styles.consequence]}>{form.help}</Text>
      {form.loading
        ? null
        : form.fields.map((field, index) => (
            <View key={field.key} style={index === 0 ? null : styles.offerPair}>
              {field.label !== null ? null : (
                <View style={styles.offerName}>
                  <TextInput
                    label={tn('repair.price.choiceName', { number: index + 1 })}
                    value={field.name}
                    onChangeText={(text) => form.setName(field.key, text)}
                    maxLength={200}
                    testID={`${testID}.${field.key}.name`}
                  />
                </View>
              )}
              <TextInput
                label={field.label ?? tn('repair.price.choiceAmount', { number: index + 1 })}
                prefix={tn('repair.desk.currency')}
                value={field.amount === null ? '' : groupedRupiah(String(field.amount))}
                onChangeText={(text) => {
                  if (acceptsRupiahText(text)) form.setAmount(field.key, parseRupiah(text));
                }}
                keyboardType="number-pad"
                selectTextOnFocus
                testID={`${testID}.${field.key}.amount`}
              />
            </View>
          ))}
    </FlowScreen>
  );
}

/** Which of the prices offered the customer picks, or none of them. */
export function PickPriceStep({
  chrome,
  ticketId,
  stale,
  choices,
  total,
  onDone,
  onCancel,
  testID = 'repair.pickPrice',
}: Omit<StepProps, 'onDone'> & {
  readonly onDone: (said: string) => void;
  readonly choices: readonly QuoteLineRow[];
  /** The agreed total now, which the picked price is added to. */
  readonly total: number;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const bleed = useBleed();
  const form = useDecideChoice({ ticketId, choices, total }, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn(form.refusing ? 'repair.price.choicesDeclineAsk' : 'repair.price.choicesPick')}
      dirty={false}
      onBack={onCancel}
      question={form.refusing ? tn('repair.price.choicesDeclineMeans') : undefined}
      primaryLabel={tn(
        form.refusing ? 'repair.action.declineChoicesYes' : 'repair.action.pickChoice',
      )}
      onPrimary={form.refusing ? form.declineAll : form.agree}
      primaryDisabled={!form.refusing && form.pickedId === null}
      primaryHint={form.refusing ? undefined : (form.hint ?? undefined)}
      secondary={
        form.refusing
          ? { label: t('core.action.back'), onPress: form.keep, testID: `${testID}.keep` }
          : {
              label: tn('repair.action.declineChoices'),
              onPress: form.askRefuse,
              testID: `${testID}.none`,
            }
      }
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Rows style={bleedMargins(bleed)}>
        {(form.refusing ? [] : form.options).map((option) => (
          <ListRow
            key={option.id}
            primaryText={option.label}
            below={<Text style={styles.offerAmount}>{option.amount}</Text>}
            selected={option.id === form.pickedId}
            bleed={bleed}
            onPress={() => form.pick(option.id)}
            testID={`${testID}.${option.id}`}
          />
        ))}
      </Rows>
      {form.refusing || form.totalLine === null ? null : (
        <Text style={styles.newTotal} testID={`${testID}.newTotal`}>
          {form.totalLine}
        </Text>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  offerTitle: { ...type.bodyBold, color: color.text, marginBottom: space.xs },
  offerAmount: { ...type.heading, ...numeric, color: color.text },
  offerName: { marginBottom: space.md },
  offerPair: { marginTop: space.xl },
  claimReason: { marginBottom: space.lg },
  method: { gap: space.md },
  // The text, not the hit box, lines up with the field above.
  useQr: { alignItems: 'flex-start', marginLeft: -space.sm },
  known: { marginBottom: space.md },
  from: { ...type.bodyBold, color: color.text, marginBottom: space.xs },
  bill: { marginTop: space.xs, marginBottom: space.sm },
  billAmount: { ...type.title, color: color.text },
  photosBelow: { marginTop: space.lg },
  photoLabel: { ...type.caption, color: color.textMuted },
  listedSection: { marginBottom: space['2xl'] },
  listedAmount: { ...type.body, ...numeric, color: color.text },
  proposal: {
    padding: space.md,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
  },
  proposalDescription: { ...type.bodyBold, color: color.text, marginTop: space.xs },
  belowBill: { ...type.caption, color: color.warning, marginTop: space.xs },
  correctAsk: { alignItems: 'flex-start', marginLeft: -space.sm, marginBottom: space.sm },
  correctLine: { alignItems: 'baseline', marginBottom: space.md },
  newTotal: { ...type.bodyBold, ...numeric, color: color.text, marginTop: space.sm },
  proposalAmount: {
    ...type.title,
    color: color.text,
    marginTop: space.xs,
    ...numeric,
  },
  proposalLabel: { ...type.caption, color: color.textMuted, marginTop: space.md },
  proposalReason: { ...type.bodySm, color: color.text },
  partsOut: { marginBottom: space.md },
  consequence: { marginBottom: space.md },
  refund: { marginTop: space.sm },
  // The caption and its link share one centre line; the link's text lines up with the box's right
  // edge, not its padded hit box, which may overhang the box's padding.
  feeLabel: { ...type.caption, color: color.textMuted },
  // The row's own room above and below its words, so it stays by its label.
  awaitedPartLabel: { zIndex: 1 },
  awaitedPartRow: { marginVertical: -space.md },
  awaitedPart: { marginTop: space.xl, gap: space.xs },
  awaitedPartRemove: { flexDirection: 'row' },
});
