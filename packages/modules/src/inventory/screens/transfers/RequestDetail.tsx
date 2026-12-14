/**
 * RequestDetail — one Permintaan barang: which store asked which, each part with how many were asked
 * (and, for the store asked, how many it has), and how it closed. The asked store sends from here,
 * turning it into a Kiriman, or declines it with why; the store that asked can withdraw it while it
 * waits.
 */
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Chip,
  ConfirmSheet,
  TextButton,
  color,
  space,
  type,
  Text,
  numeric,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote } from '../../../screen-kit/index.js';
import {
  ActionErrorBanner,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import { useInventoryRuntime } from '../../runtime.js';
import { storeName } from '../../transfers/form.js';
import {
  requestChip,
  requestLineText,
  requestLines,
  requestMoves,
  requestSize,
  requestTitle,
  useStockRequest,
  useWithdrawRequest,
} from '../../transfers/request-forms.js';
import type { StockRequestDetailRow } from '../../transfers/requests.js';
import { useStores } from '../../transfers/stores.js';

export interface RequestDetailProps {
  readonly requestId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  /** Send the parts: a Kiriman filled from the request. */
  readonly onSend: (request: StockRequestDetailRow) => void;
  readonly onDecline: (request: StockRequestDetailRow) => void;
  /** The Kiriman that answered it. */
  readonly onOpenTransfer: (transferId: string) => void;
  /** What the last step did ("Permintaan dikirim."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function RequestDetail({
  requestId,
  chrome,
  onBack,
  onSend,
  onDecline,
  onOpenTransfer,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'inventory.request',
}: RequestDetailProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const { note: done, say: setDone } = useDoneNote<InventoryKey>((key) => ti(key));
  const say = (key: InventoryKey | null): void => {
    onClearNotice();
    setDone(key);
  };
  const { runner, withdraw } = useWithdrawRequest(() => say('inventory.request.done.withdrawn'));
  const query = useStockRequest(requestId, reloadNonce);
  const request = query.status === 'ready' ? query.data : undefined;
  const moves =
    request === undefined
      ? { send: false, decline: false, withdraw: false, nothingHere: false }
      : requestMoves(request, runtime);
  const shownNotice = done ?? notice;

  return (
    <AppShell
      scrollable
      title={ti('inventory.request.detail.title')}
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
      bottomAction={
        request === undefined || !moves.send ? undefined : (
          <Button
            label={ti('inventory.request.action.send')}
            onPress={() => onSend(request)}
            disabled={runner.busy}
            testID={`${testID}.send`}
          />
        )
      }
      overlay={
        confirmWithdraw && request !== undefined ? (
          <ConfirmSheet
            title={ti('inventory.request.withdraw.title')}
            message={ti('inventory.request.withdraw.message', {
              store: storeName(stores, request.fromStoreId),
            })}
            confirmLabel={ti('inventory.request.action.withdraw')}
            tone="destructive"
            onConfirm={() => {
              setConfirmWithdraw(false);
              say(null);
              withdraw(request);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmWithdraw(false)}
            testID={`${testID}.withdrawConfirm`}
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
        {(row) => (row === undefined ? null : renderRequest(row))}
      </QueryView>
    </AppShell>
  );

  function renderRequest(row: StockRequestDetailRow): React.JSX.Element {
    const chip = requestChip(row);
    return (
      <View testID={`${testID}.content`}>
        <Card testID={`${testID}.summary`}>
          {/* The other store leads; where it stands and how much follow. */}
          <Text style={styles.lead}>{requestTitle(row, stores)}</Text>
          <View style={styles.summaryTop}>
            <Chip label={chip.label} icon={chip.icon} tone={chip.tone} testID={`${testID}.state`} />
            <Text style={styles.size}>{requestSize(row)}</Text>
          </View>
          {requestLines(row).map((line) => (
            <Text key={line} style={styles.meta}>
              {line}
            </Text>
          ))}
          {row.closeReason === null ? null : (
            <Text style={styles.note} testID={`${testID}.reason`}>
              {ti('inventory.request.detail.reason', { reason: row.closeReason })}
            </Text>
          )}
          {row.note === null ? null : <Text style={styles.note}>{row.note}</Text>}
          {row.transferId === null ? null : (
            <View style={styles.link}>
              <TextButton
                label={ti('inventory.request.detail.transfer')}
                onPress={() => onOpenTransfer(row.transferId!)}
                edge="start"
                testID={`${testID}.transfer`}
              />
            </View>
          )}
        </Card>

        {moves.nothingHere ? (
          <Text style={styles.nothingHere} testID={`${testID}.nothingHere`}>
            {ti('inventory.request.detail.nothingHere')}
          </Text>
        ) : null}
        <Section title={ti('inventory.request.detail.lines')} testID={`${testID}.lines`}>
          <Rows>
            {row.lines.map((line) => {
              const shown = requestLineText(row, line);
              return (
                <View
                  key={line.itemId}
                  style={styles.line}
                  testID={`${testID}.line.${line.itemId}`}
                >
                  <View style={styles.lineTop}>
                    <Text style={styles.lineName}>{line.name}</Text>
                    <Text style={styles.lineQty}>{shown.qty}</Text>
                  </View>
                  {shown.meta === null ? null : (
                    <Text style={[styles.qty, shown.short && moves.decline ? styles.short : null]}>
                      {shown.meta}
                    </Text>
                  )}
                </View>
              );
            })}
          </Rows>
        </Section>

        {moves.decline ? (
          // Turning it down is the rarer answer: apart at the end, never beside Kirim.
          <View style={styles.withdraw}>
            <TextButton
              label={ti('inventory.request.decline.confirm')}
              tone="danger"
              onPress={() => onDecline(row)}
              disabled={runner.busy}
              testID={`${testID}.decline`}
            />
          </View>
        ) : null}
        {moves.withdraw ? (
          <View style={styles.withdraw}>
            <TextButton
              label={ti('inventory.request.action.withdraw')}
              tone="danger"
              onPress={() => setConfirmWithdraw(true)}
              disabled={runner.busy}
              testID={`${testID}.withdraw`}
            />
          </View>
        ) : null}
      </View>
    );
  }
}

const styles = StyleSheet.create({
  lead: { ...type.bodyBold, color: color.text },
  summaryTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.sm,
  },
  size: { ...type.bodySm, color: color.textMuted, ...numeric },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  note: { ...type.body, color: color.text, marginTop: space.sm },
  link: { marginTop: space.sm, alignItems: 'flex-start' },
  line: { gap: space.xs, paddingVertical: space.sm },
  lineTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  lineName: { ...type.body, color: color.text, flex: 1 },
  lineQty: { ...type.body, fontWeight: '600', color: color.text, ...numeric },
  qty: { ...type.bodySm, color: color.textMuted, ...numeric },
  short: { color: color.warning },
  nothingHere: { ...type.bodyBold, color: color.warning, marginTop: space.lg },
  withdraw: { marginTop: space['2xl'], alignItems: 'center' },
});
