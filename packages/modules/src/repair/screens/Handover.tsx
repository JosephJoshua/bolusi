/**
 * Handover — giving the device back: the counter goes through the checklist with the customer
 * (they tried the phone, the accessories came back; anything not ticked needs a note), the customer
 * pays what is left (in one or more methods), a photo of the handover and their signature, then
 * one tap records it all. What they owe is the
 * price on a repaired phone or the fee on a cancelled one, less the DP; a DP above it goes back.
 * Only an owner may let the phone go unpaid ("Bayar nanti"), which leaves a debt.
 */
import { formatMoney, keepNumbersWhole } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Card,
  Columns,
  PhotoSlot,
  TileGrid,
  RollingText,
  TextButton,
  TextInput,
  CheckGrid,
  border,
  color,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { cancelFeeText, endFeeLabel } from '../labels.js';
import type { MediaRef } from '@bolusi/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';

import { ChangeCheckSheet, PaymentLines } from '../../money/screens/PaymentLines.js';
import { QrisStep, useQrStepBack } from '../../money/screens/QrisStep.js';
import { canSimulateQris } from '../../money/qris.js';
import { tn } from '../i18n.js';
import {
  capturedThumbnailRef,
  amountOwed,
  ticketBalance,
  repairAbilities,
  staleStep,
  ticketStatus,
  type HandoverDraft,
} from '../flows.js';
import {
  DownPaymentRows,
  useStackedRows,
  FlowScreen,
  Section,
  PhotoThumb,
  QueryView,
  StatusChip,
  repairStyles,
  type RepairChrome,
} from './parts.js';
import { useDiscardConfirm } from './discard.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { handoverLineLabel } from '../handover-checks.js';
import { handoverHintPart, handoverSignatureLabel, useHandoverForm } from '../handover-form.js';
import { HANDOVER_PHOTO_WARNING_KEY, useHandoverPhotoWarning } from '../handover-photo-warning.js';
import { freeHandoverLines } from '../free-handover.js';
import { bonNotice, payLaterLines } from '../handover-payment.js';
import { ta } from '../../approvals/i18n.js';
import { useRepairQuery, useRepairRuntime } from '../runtime.js';

export interface HandoverProps {
  readonly ticketId: string;
  readonly chrome: RepairChrome;
  readonly now: () => number;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  /** Lets hardware back ask before dropping the photo and signature taken here. */
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** This user's handover of this ticket in progress, kept by the shell; read once at mount. */
  readonly restoredDraft?: HandoverDraft | null | undefined;
  /** Keeps the handover in progress (null once it is done or dropped), as an intake does. */
  readonly onDraftChange?: ((draft: HandoverDraft | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function Handover({
  ticketId,
  chrome,
  now,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  restoredDraft,
  onDraftChange,
  testID = 'repair.handover',
}: HandoverProps): React.JSX.Element {
  const stackedRows = useStackedRows();
  const runtime = useRepairRuntime();
  // Read once: a draft is this ticket's only when the shell kept it for this ticket.
  const [restored] = useState(() => (restoredDraft?.ticketId === ticketId ? restoredDraft : null));
  const [photo, setPhoto] = useState<MediaRef | null>(restored?.photo ?? null);
  const [signature, setSignature] = useState<MediaRef | null>(restored?.signature ?? null);
  const [note, setNote] = useState(restored?.note ?? '');
  const [collectedBy, setCollectedBy] = useState(restored?.collectedBy ?? null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useRepairQuery(
    async (rt) => (await rt.query('getTicket', { ticketId })).rows[0],
    `handover:${ticketId}:${String(reloadNonce)}`,
  );
  // Handed back, reopened or held by a new proposal on another device meanwhile: say so rather
  // than take a signature for a handover that would be refused.
  const can = useMemo(() => repairAbilities(runtime.hasPermission), [runtime]);
  const ticket = query.status === 'ready' ? query.data : undefined;
  const photoWarning = useHandoverPhotoWarning(ticketId, photo);
  const handover = useHandoverForm(
    ticketId,
    ticket,
    { photo, signature, note, collectedBy, now },
    () => {
      onDraftChange?.(null);
      onDone();
    },
    restored,
  );
  const { runner, accounts, due, qris, payment, checks, ready, changeCheck } = handover;
  const bon = bonNotice(payment);
  const stale =
    ticket === undefined ? null : staleStep({ kind: 'handover' }, ticket, can, runtime.userId);
  // The payment section shows: something is left to pay and the handover can still finish.
  const paying = due > 0 && stale === null;

  const dirty = stale === null && handover.touched;
  const discard = useDiscardConfirm({
    dirty,
    onRegisterDiscardGuard: useQrStepBack(
      onRegisterDiscardGuard,
      payment.qris.open !== null,
      payment.qris.close,
    ),
    onDiscard: () => onDraftChange?.(null),
    testID,
  });

  // Kept as it is filled in, so a lock, a font-size change or Android recreating the app brings
  // the counter back to this handover with the signature and payment still there.
  const draft: HandoverDraft = {
    kind: 'handover',
    ticketId,
    photo,
    signature,
    note,
    ...(collectedBy === null ? {} : { collectedBy }),
    ticked: [...checks.ticked],
    payment: {
      ...payment.draft,
      lines: payment.draft.lines === null ? null : [...payment.draft.lines],
    },
  };
  // Published when what was entered changes, not on every render.
  const draftKey = JSON.stringify(draft);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  useEffect(() => {
    onDraftChange?.(dirty ? latestDraft.current : null);
  }, [dirty, draftKey, onDraftChange]);

  // A kept handover can outlive its captures: one no saved record refers to is deleted a day after
  // it was taken (06 §7). One that no longer loads is taken again rather than sent missing.
  useEffect(() => {
    if (restored === null) return;
    let live = true;
    const check = (ref: MediaRef | null, drop: () => void): void => {
      if (ref === null) return;
      void runtime
        .loadThumbnail(capturedThumbnailRef(ref))
        .catch(() => ({ kind: 'unavailable' }) as const)
        .then((state) => {
          if (live && state.kind !== 'ready') drop();
        });
    };
    check(restored.photo, () => setPhoto(null));
    check(restored.signature, () => setSignature(null));
    return () => {
      live = false;
    };
  }, [restored, runtime]);

  const capture = (
    take: () => Promise<{ readonly mediaRef: MediaRef } | null>,
    keep: (ref: MediaRef) => void,
  ): void => {
    void runner.run(take).then((captured) => {
      if (captured !== undefined && captured !== null) keep(captured.mediaRef);
    });
  };

  const submit = handover.submit;
  const missing = ready ? null : handoverHintPart(handover.hint);
  const checking = checks.lines.length > 0 && stale === null;
  const noteField = (
    <TextInput
      label={tn(checks.noteNeeded ? 'repair.handover.noteNeeded' : 'repair.handover.note')}
      value={note}
      onChangeText={setNote}
      multiline
      testID={`${testID}.note`}
    />
  );

  if (payment.qris.open !== null && qris.port !== undefined) {
    return (
      <QrisStep
        chrome={chrome}
        open={payment.qris.open}
        port={qris.port}
        canSimulate={canSimulateQris(runtime.hasPermission)}
        onPaid={payment.qris.paid}
        onRenew={payment.qris.renew}
        onTakeByHand={payment.qris.takeByHand}
        onCancel={payment.qris.cancelOpen}
        onClose={payment.qris.close}
        testID={`${testID}.qris`}
      />
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      wide
      title={tn('repair.handover.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={
        <>
          {discard.overlay}
          <ChangeCheckSheet check={changeCheck} testID={testID} />
        </>
      }
      primaryLabel={tn('repair.action.handover')}
      onPrimary={submit}
      primaryDisabled={!ready}
      primaryHint={tn(handover.hint)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      stale={stale}
      testID={testID}
    >
      {/* On a tablet the payment and the proof sit beside what is handed over. */}
      <Columns
        testID={`${testID}.columns`}
        start={
          <>
            <QueryView
              query={query}
              onBack={onCancel}
              onRetry={() => setReloadNonce((n) => n + 1)}
              testID={`${testID}.ticket`}
            >
              {(shown) =>
                shown === undefined ? null : (
                  <Card testID={`${testID}.summary`}>
                    <StatusChip status={ticketStatus(shown)} testID={`${testID}.status`} />
                    <Text style={styles.customer}>{shown.customerName}</Text>
                    <Text style={repairStyles.muted}>
                      {keepNumbersWhole(
                        `${shown.deviceBrand} ${shown.deviceModel} · ${shown.ticketNumber}`,
                      )}
                    </Text>
                    {/* What the customer signs for: the cancellation fee, never the repair price. A
                  ticket cancelled before fees existed charged nothing. */}
                    <View
                      style={[
                        repairStyles.row,
                        stackedRows && repairStyles.rowStacked,
                        styles.total,
                      ]}
                    >
                      <Text
                        style={[
                          styles.totalLabel,
                          repairStyles.rowText,
                          stackedRows && repairStyles.rowTextStacked,
                        ]}
                      >
                        {shown.outcome === 'cancelled'
                          ? endFeeLabel(shown)
                          : tn('repair.price.total')}
                      </Text>
                      <RollingText
                        value={amountOwed(shown) + shown.reduced}
                        style={[repairStyles.heading, repairStyles.rowValue]}
                        testID={`${testID}.total`}
                      >
                        {/* Before any reduction, which the rows below take off. */}
                        {shown.outcome === 'cancelled'
                          ? cancelFeeText(amountOwed(shown) + shown.reduced)
                          : formatMoney(amountOwed(shown) + shown.reduced)}
                      </RollingText>
                    </View>
                    {shown.outcome === 'cancelled' ? (
                      <Text style={repairStyles.muted} testID={`${testID}.cancelled`}>
                        {tn('repair.handover.cancelled')}
                      </Text>
                    ) : null}
                    <DownPaymentRows
                      total={amountOwed(shown)}
                      balance={ticketBalance(shown)}
                      reduced={shown.reduced}
                      refunds={shown.refunds}
                      downPayment={shown.downPayment}
                      // The DP and anything paid at this counter already (a QR): all of it is paid.
                      paidLabel="repair.price.paid"
                      testID={testID}
                    />
                  </Card>
                )
              }
            </QueryView>
            {handover.free !== null && handover.free.access.kind !== 'waiting' && stale === null ? (
              <AskedPart asked={missing === 'free'} section>
                <Section title={tn('repair.handover.free')} testID={`${testID}.free`}>
                  <View style={styles.payLater}>
                    {handover.free.access.kind === 'ask' ? (
                      <TextInput
                        label={tn('repair.handover.freeReason')}
                        value={handover.free.reason}
                        onChangeText={handover.free.setReason}
                        multiline
                        testID={`${testID}.freeReason`}
                      />
                    ) : null}
                    {freeHandoverLines(handover.free.access).map((line) => (
                      <Text
                        key={line.id}
                        style={repairStyles.muted}
                        testID={`${testID}.free.${line.id}`}
                      >
                        {line.text}
                      </Text>
                    ))}
                    {handover.free.access.kind === 'ask' ? (
                      <Button
                        label={ta('approvals.action.ask')}
                        variant="secondary"
                        disabled={handover.free.reason.trim() === '' || runner.busy}
                        onPress={() => {
                          const free = handover.free;
                          if (free !== null) void runner.run(free.ask);
                        }}
                        testID={`${testID}.askFree`}
                      />
                    ) : null}
                  </View>
                </Section>
              </AskedPart>
            ) : null}
            {!checking ? null : (
              <AskedPart asked={missing === 'checks'} section>
                <Section title={tn('repair.handover.checks')} testID={`${testID}.checks`}>
                  {/* A grid, not a sideways row: every line must be in sight to be gone through. */}
                  <View testID={`${testID}.checkList`}>
                    <CheckGrid
                      options={checks.lines.map((line) => ({
                        value: `${line.kind}.${line.item}`,
                        label: handoverLineLabel(line),
                      }))}
                      selected={checks.lines
                        .filter((line) => line.done)
                        .map((line) => `${line.kind}.${line.item}`)}
                      onToggle={(value) => {
                        const line = checks.lines.find((l) => `${l.kind}.${l.item}` === value);
                        if (line !== undefined) checks.toggle(line);
                      }}
                      testID={`${testID}.check`}
                    />
                  </View>
                  {/* Why a line stays open is written where it stays open. */}
                  {checks.noteNeeded ? <View style={styles.why}>{noteField}</View> : null}
                </Section>
              </AskedPart>
            )}
          </>
        }
        end={
          <>
            {paying ? (
              <AskedPart asked={missing === 'payment'} section>
                <Section
                  title={tn('repair.handover.payment')}
                  action={
                    !payment.canPayLater ? undefined : (
                      <TextButton
                        label={tn(
                          payment.unpaid ? 'repair.handover.payNow' : 'repair.handover.payLater',
                        )}
                        onPress={() => {
                          // A refusal of the other way to settle no longer applies.
                          runner.clearError();
                          payment.togglePayLater();
                        }}
                        testID={`${testID}.payLater`}
                      />
                    )
                  }
                  testID={`${testID}.payment`}
                >
                  {payment.unpaid && !payment.payingPart ? null : (
                    <PaymentLines
                      lines={payment.lines}
                      entry={payment.entry}
                      partial={payment.unpaid}
                      optional={payment.unpaid}
                      deposit={payment.deposit}
                      accounts={accounts}
                      onChange={payment.setLines}
                      newKey={payment.newKey}
                      qris={payment.qris}
                      testID={`${testID}.pay`}
                    />
                  )}
                  {payment.unpaid ? (
                    <View style={[styles.payLater, payment.payingPart && styles.rest]}>
                      {bon === null ? null : (
                        <Banner variant={bon.tone} message={bon.text} testID={`${testID}.bon`} />
                      )}
                      {payment.payingPart ? null : (
                        <View style={styles.payPart}>
                          <TextButton
                            label={tn('repair.handover.payPart')}
                            icon="add"
                            onPress={payment.payPart}
                            testID={`${testID}.payPart`}
                          />
                        </View>
                      )}
                      {payment.needsReason ? (
                        <TextInput
                          label={tn('repair.handover.payLaterReason')}
                          value={payment.unpaidReason}
                          onChangeText={payment.setUnpaidReason}
                          multiline
                          testID={`${testID}.unpaidReason`}
                        />
                      ) : null}
                      {payLaterLines(payment).map((line) => (
                        <Text
                          key={line.id}
                          style={repairStyles.muted}
                          testID={`${testID}.${line.id}`}
                        >
                          {line.text}
                        </Text>
                      ))}
                      {payment.access.kind === 'ask' ? (
                        <Button
                          label={ta('approvals.action.ask')}
                          variant="secondary"
                          disabled={payment.unpaidReason.trim() === '' || runner.busy}
                          onPress={() => void runner.run(payment.askPayLater)}
                          testID={`${testID}.askPayLater`}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </Section>
              </AskedPart>
            ) : null}
            {/* Its own gap when nothing comes before it in its column: the start of a section. */}
            <View style={paying ? repairStyles.gap : styles.proof}>
              {collectedBy === null ? null : (
                <AskedPart asked={missing === 'taker'}>
                  <TextInput
                    label={tn('repair.handover.collectedBy')}
                    value={collectedBy}
                    onChangeText={setCollectedBy}
                    autoFocus
                    testID={`${testID}.collectedBy`}
                  />
                </AskedPart>
              )}
              <View style={styles.otherTaker}>
                <TextButton
                  label={tn(
                    collectedBy === null
                      ? 'repair.handover.otherTaker'
                      : 'repair.handover.customerTakes',
                  )}
                  onPress={() => {
                    setCollectedBy(collectedBy === null ? '' : null);
                    // Whoever signed was not the one taking it.
                    setSignature(null);
                  }}
                  testID={`${testID}.otherTaker`}
                />
              </View>

              <AskedPart asked={missing === 'proof'}>
                <TileGrid min={2} testID={`${testID}.proof`}>
                  <PhotoSlot
                    label={tn('repair.handover.photo')}
                    actionLabel={tn(photo === null ? 'repair.photo.take' : 'repair.photo.retake')}
                    image={
                      photo === null ? null : (
                        <PhotoThumb
                          photo={capturedThumbnailRef(photo)}
                          testID={`${testID}.photoThumb`}
                        />
                      )
                    }
                    onPress={() =>
                      capture(
                        () => runtime.capturePhoto({ title: tn('repair.handover.photo') }),
                        setPhoto,
                      )
                    }
                    testID={`${testID}.photo`}
                  />
                  <PhotoSlot
                    label={handoverSignatureLabel(collectedBy)}
                    emptyIcon="signature"
                    actionLabel={tn(
                      signature === null ? 'repair.handover.sign' : 'repair.handover.signAgain',
                    )}
                    image={
                      signature === null ? null : (
                        <PhotoThumb
                          photo={capturedThumbnailRef(signature)}
                          testID={`${testID}.signatureThumb`}
                        />
                      )
                    }
                    onPress={() =>
                      capture(
                        () =>
                          runtime.captureSignature({ title: handoverSignatureLabel(collectedBy) }),
                        setSignature,
                      )
                    }
                    testID={`${testID}.signature`}
                  />
                </TileGrid>
              </AskedPart>
              {photoWarning === null ? null : (
                <View style={styles.photoWarning}>
                  <Banner
                    variant="warning"
                    message={tn(HANDOVER_PHOTO_WARNING_KEY[photoWarning])}
                    testID={`${testID}.photoWarning`}
                  />
                </View>
              )}
            </View>
            {checking && checks.noteNeeded ? null : <View style={styles.note}>{noteField}</View>}
          </>
        }
      />
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  customer: { ...type.title, color: color.text, marginTop: space.md },
  total: {
    marginTop: space.md,
    paddingTop: space.md,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  totalLabel: { ...type.bodyBold, color: color.text },
  payLater: { gap: space.sm },
  // What is left to pay later, under what is paid now.
  rest: { marginTop: space.lg },
  // The text, not the hit box, lines up with the lines around it.
  payPart: { alignItems: 'flex-start', marginLeft: -space.sm },
  proof: { marginTop: space.xl },
  otherTaker: { alignItems: 'flex-start', marginLeft: -space.sm, marginVertical: space.xs },
  photoWarning: { marginTop: space.md },
  why: { marginTop: space.md },
  note: { marginTop: space.md },
});
