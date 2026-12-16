/**
 * TransferDetail — one transfer: which stores, each part with how many arrived and how many have
 * not, and what happened since (arrivals, settlements, a cancel). The receiving store receives from
 * here; the sender cancels before anything arrived; the sending owner settles what is left open.
 */
import { t } from '@bolusi/i18n';
import { useCancelTransfer } from '../../transfers/actions.js';
import {
  AppShell,
  Banner,
  BottomActions,
  Button,
  Card,
  Chip,
  Columns,
  ConfirmSheet,
  Fact,
  FactGrid,
  TextButton,
  Timeline,
  color,
  space,
  type,
  Text,
  numeric,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, useJustReplaced } from '../../../screen-kit/index.js';
import {
  ActionErrorBanner,
  MoreSheet,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import { otherStoreText } from '../../transfers/form.js';
import type { TransferArrivalRow, TransferDetailRow } from '../../transfers/queries.js';
import type { TransferLineState } from '../../transfers/state.js';
import {
  lineProgress,
  lineStatus,
  overWarning,
  sentLine,
  transferHistory,
  transferLead,
  transferMoreMoves,
} from '../../transfers/view.js';
import { useStores } from '../../transfers/stores.js';
import {
  canPriceLine,
  useLinePrices,
  useShippingPriceAccess,
} from '../../transfers/shipping-price-forms.js';
import type { ShippingPriceRow } from '../../transfers/shipping-price-queries.js';
import { LinePrice, LinePriceSheet, ShippingTotal } from './ShippingPrices.js';
import { canTrack, lateHint, trackingFacts, transferChip } from '../../transfers/tracking-forms.js';

export interface TransferDetailProps {
  readonly transferId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onReceive: (transfer: TransferDetailRow) => void;
  readonly onSettle: (transfer: TransferDetailRow) => void;
  /** Void the newest arrival here that still stands, recorded by mistake (owners). */
  readonly onVoidArrival: (transfer: TransferDetailRow, arrival: TransferArrivalRow) => void;
  /** Note how it travels (the sender). */
  readonly onTrack: (transfer: TransferDetailRow) => void;
  /** What the last step did ("Barang dikirim."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function TransferDetail({
  transferId,
  chrome,
  onBack,
  onReceive,
  onSettle,
  onVoidArrival,
  onTrack,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'inventory.transfer',
}: TransferDetailProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const cancelTransfer = useCancelTransfer(() => say('inventory.transfer.done.cancelled'));
  const { runner } = cancelTransfer;
  const stores = useStores();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const shippingAccess = useShippingPriceAccess();
  const [pricing, setPricing] = useState<ShippingPriceRow | null>(null);
  const { note: done, say: setDone } = useDoneNote<InventoryKey>((key) => ti(key));
  const query = useInventoryQuery(
    async (rt) => (await rt.query('getTransfer', { transferId })).rows[0],
    `transfer:${transferId}:${String(reloadNonce)}`,
  );
  const transfer = query.status === 'ready' ? query.data : undefined;
  const now = (): number => runtime.now?.() ?? Date.now();
  const prices = useLinePrices(transfer, shippingAccess, reloadNonce);
  const lead = transfer === undefined ? null : transferLead(transfer, runtime);
  const steps = lead?.steps ?? [];
  const primary = lead?.primary ?? null;
  const primaryHeld = useJustReplaced(primary);
  const more = transfer === undefined ? [] : transferMoreMoves(transfer, runtime);
  const shownNotice = done ?? notice;
  const say = (key: InventoryKey | null): void => {
    onClearNotice();
    setDone(key);
  };

  const cancel = (row: TransferDetailRow): void => {
    setConfirmCancel(false);
    say(null);
    cancelTransfer.cancel(row);
  };

  return (
    <AppShell
      scrollable
      wide={(transfer?.arrivals.length ?? 0) + (transfer?.settlements.length ?? 0) > 0}
      title={
        transfer === undefined ? ti('inventory.transfer.section') : otherStoreText(transfer, stores)
      }
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={
        runner.errorCode !== null ? (
          <ActionErrorBanner
            errorCode={runner.errorCode}
            onDismiss={runner.clearError}
            testID={`${testID}.error`}
          />
        ) : shownNotice !== null ? (
          <Banner
            variant="info"
            message={ti(shownNotice)}
            onPress={() => say(null)}
            testID={`${testID}.notice`}
          />
        ) : undefined
      }
      pageBanner={
        transfer === undefined ? undefined : overWarning(transfer) !== null ? (
          <Banner
            variant="warning"
            message={ti(overWarning(transfer)!)}
            testID={`${testID}.overHint`}
          />
        ) : lateHint(transfer, now()) !== null ? (
          <Banner
            variant="warning"
            message={lateHint(transfer, now())!}
            testID={`${testID}.lateHint`}
          />
        ) : undefined
      }
      bottomAction={
        transfer === undefined || (primary === null && more.length === 0) ? undefined : (
          <BottomActions
            primary={
              primary === null ? undefined : (
                <Button
                  label={ti(
                    primary === 'receive'
                      ? 'inventory.transfer.action.receive'
                      : (lead?.settleLabel ?? 'inventory.transfer.action.settle'),
                  )}
                  onPress={() => {
                    if (primaryHeld) return;
                    if (primary === 'receive') onReceive(transfer);
                    else onSettle(transfer);
                  }}
                  disabled={runner.busy}
                  testID={`${testID}.${primary}`}
                />
              )
            }
            more={
              more.length === 0 ? undefined : (
                <Button
                  label={ti('inventory.transfer.action.more')}
                  variant="secondary"
                  onPress={() => setMoreOpen(true)}
                  disabled={runner.busy}
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      overlay={
        pricing !== null && transfer !== undefined ? (
          <LinePriceSheet
            transferId={transfer.id}
            row={pricing}
            onDone={() => {
              setPricing(null);
              setReloadNonce((n) => n + 1);
              say('inventory.shippingPrice.saved');
            }}
            onClose={() => setPricing(null)}
            testID={`${testID}.linePrice`}
          />
        ) : moreOpen && transfer !== undefined ? (
          <MoreSheet
            title={ti('inventory.transfer.action.more')}
            moves={more.map((move) => ({
              key: move.key,
              label: ti('inventory.transfer.voidArrival.action'),
              danger: true,
              onPress: () => onVoidArrival(transfer, move.arrival),
            }))}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          />
        ) : confirmCancel && transfer !== undefined ? (
          <ConfirmSheet
            title={ti('inventory.transfer.cancel.title')}
            message={ti('inventory.transfer.cancel.message')}
            confirmLabel={ti('inventory.transfer.action.cancel')}
            tone="destructive"
            onConfirm={() => cancel(transfer)}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmCancel(false)}
            testID={`${testID}.cancelConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(row) => (row === undefined ? null : renderTransfer(row))}
      </QueryView>
    </AppShell>
  );

  function renderTracking(row: TransferDetailRow): React.JSX.Element | null {
    const facts = trackingFacts(row);
    const tracks = canTrack(row, runtime);
    if (facts.length === 0 && !tracks) return null;
    return (
      <Section
        title={ti('inventory.tracking.section')}
        action={
          tracks ? (
            <TextButton
              label={ti(facts.length === 0 ? 'inventory.tracking.add' : 'inventory.tracking.edit')}
              onPress={() => onTrack(row)}
              disabled={runner.busy}
              testID={`${testID}.track`}
            />
          ) : undefined
        }
        testID={`${testID}.tracking`}
      >
        {facts.length === 0 ? (
          <Text style={styles.meta}>{ti('inventory.tracking.empty')}</Text>
        ) : (
          <FactGrid>
            {facts.map((fact) => (
              <Fact
                key={fact.key}
                label={fact.label}
                value={fact.value}
                wide={fact.wide}
                testID={`${testID}.tracking.${fact.key}`}
              />
            ))}
          </FactGrid>
        )}
      </Section>
    );
  }

  function renderTransfer(row: TransferDetailRow): React.JSX.Element {
    // The late banner above says "terlambat" once, unless the over warning took its place.
    const stage = transferChip(row, now(), overWarning(row) === null);
    const history = transferHistory(row);
    return (
      <View testID={`${testID}.content`}>
        <Columns
          testID={`${testID}.columns`}
          start={
            <>
              <Card testID={`${testID}.summary`}>
                <View style={styles.summaryTop}>
                  <Text style={styles.number}>{row.transferNumber}</Text>
                  <Chip
                    label={stage.label}
                    icon={stage.icon}
                    tone={stage.tone}
                    testID={`${testID}.stage`}
                  />
                </View>
                <Text style={styles.meta}>{sentLine(row)}</Text>
                {row.note === null ? null : <Text style={styles.note}>{row.note}</Text>}
              </Card>

              {renderTracking(row)}

              <Section
                title={ti('inventory.transfer.detail.lines')}
                action={
                  lead?.settleQuietly === true ? (
                    <TextButton
                      label={ti('inventory.transfer.action.settle')}
                      onPress={() => onSettle(row)}
                      disabled={runner.busy}
                      testID={`${testID}.settleQuiet`}
                    />
                  ) : undefined
                }
                testID={`${testID}.lines`}
              >
                <Rows>
                  {row.lines.map((line) => {
                    const price = prices.of(line.itemId);
                    return (
                      <TransferLine
                        key={line.itemId}
                        line={line}
                        stage={row.stage}
                        price={
                          price === undefined ? null : (
                            <LinePrice
                              row={price}
                              editable={canPriceLine(price, row, shippingAccess)}
                              onEdit={() => setPricing(price)}
                              testID={`${testID}.shippingPrice.${line.itemId}`}
                            />
                          )
                        }
                        testID={`${testID}.line.${line.itemId}`}
                      />
                    );
                  })}
                </Rows>
                <ShippingTotal
                  prices={prices}
                  onBack={onBack}
                  onRetry={() => setReloadNonce((n) => n + 1)}
                  testID={testID}
                />
              </Section>
            </>
          }
          end={
            history.length === 0 ? null : (
              <Section title={ti('inventory.transfer.detail.history')} testID={`${testID}.history`}>
                <Timeline entries={history} testID={`${testID}.timeline`} />
              </Section>
            )
          }
        />

        {steps.includes('cancel') ? (
          <View style={styles.cancel}>
            <TextButton
              label={ti('inventory.transfer.action.cancel')}
              tone="danger"
              onPress={() => setConfirmCancel(true)}
              disabled={runner.busy}
              testID={`${testID}.cancel`}
            />
          </View>
        ) : null}
      </View>
    );
  }
}

// The name takes the whole width and what came of it reads under it, so a long name never wraps
// into a narrow column beside the counts.
function TransferLine({
  line,
  stage,
  price,
  testID,
}: {
  readonly line: TransferLineState;
  readonly stage: TransferDetailRow['stage'];
  /** The line's harga kirim at a Gudang, under what came of it. */
  readonly price: React.ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  const status = lineStatus(line, stage);
  return (
    <View style={styles.line} testID={testID}>
      <Text style={styles.lineName}>{line.name}</Text>
      <Text style={styles.qty}>
        <Text testID={`${testID}.qty`}>{lineProgress(line)}</Text>
        {status === null ? null : (
          <>
            {' · '}
            <Text
              style={status.tone === 'danger' ? styles.over : styles.short}
              testID={`${testID}.status`}
            >
              {status.text}
            </Text>
          </>
        )}
      </Text>
      {price}
    </View>
  );
}

const styles = StyleSheet.create({
  // The number, then its status under it: the same place on every transfer at every width.
  summaryTop: { alignItems: 'flex-start', gap: space.sm },
  number: { ...type.heading, color: color.text, ...numeric },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  note: { ...type.body, color: color.text, marginTop: space.sm },
  line: { gap: space.xs, paddingVertical: space.sm },
  lineName: { ...type.body, color: color.text },
  qty: { ...type.bodySm, color: color.textMuted, ...numeric },
  short: { color: color.warning },
  over: { color: color.danger },
  // Kept apart and centred at the end, like cancelling a servisan: never read as the next step.
  cancel: { marginTop: space['2xl'], alignItems: 'center' },
});
