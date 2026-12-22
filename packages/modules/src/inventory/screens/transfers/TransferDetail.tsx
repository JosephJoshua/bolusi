/**
 * TransferDetail: one Kiriman's page on the phone (transfers/transfer-page.ts says what it shows and
 * offers), with the sheets its moves open.
 */
import { t } from '@bolusi/i18n';
import { ConfirmSheet } from '@bolusi/ui';
import { useState } from 'react';

import { RecordScreen } from '../../../screen-kit/screens/record-view.js';
import type { ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import type { TransferArrivalRow, TransferDetailRow } from '../../transfers/queries.js';
import type { ShippingPriceRow } from '../../transfers/shipping-price-queries.js';
import type { TransferMove } from '../../transfers/transfer-page.js';
import { useTransferPage } from '../../transfers/use-transfer-page.js';
import { LinePriceSheet } from './ShippingPrices.js';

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
  const { query, transfer, page, runner, reload, shown, say, cancel } = useTransferPage({
    transferId,
    notice,
    onClearNotice,
  });
  const [cancelling, setCancelling] = useState(false);
  const [pricing, setPricing] = useState<ShippingPriceRow | null>(null);
  const move = (to: TransferMove): void => {
    if (transfer === undefined) return;
    switch (to.kind) {
      case 'receive':
        return onReceive(transfer);
      case 'settle':
        return onSettle(transfer);
      case 'track':
        return onTrack(transfer);
      case 'voidArrival':
        return onVoidArrival(transfer, to.arrival);
      case 'price':
        return setPricing(to.price);
      case 'cancel':
        return setCancelling(true);
    }
  };
  return (
    <RecordScreen
      title={ti('inventory.transfer.section')}
      chrome={chrome}
      query={query}
      page={page}
      onRetry={reload}
      onMove={move}
      onBack={onBack}
      hideBack={hideBack}
      runner={runner}
      notice={shown === null ? null : ti(shown)}
      onClearNotice={() => say(null)}
      overlay={
        transfer === undefined ? undefined : pricing !== null ? (
          <LinePriceSheet
            transferId={transfer.id}
            row={pricing}
            onDone={() => {
              setPricing(null);
              reload();
              say('inventory.shippingPrice.saved');
            }}
            onClose={() => setPricing(null)}
            testID={`${testID}.linePrice`}
          />
        ) : cancelling ? (
          <ConfirmSheet
            title={ti('inventory.transfer.cancel.title')}
            message={ti('inventory.transfer.cancel.message')}
            confirmLabel={ti('inventory.transfer.action.cancel')}
            tone="destructive"
            onConfirm={() => {
              setCancelling(false);
              cancel(transfer);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setCancelling(false)}
            testID={`${testID}.cancelConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    />
  );
}
