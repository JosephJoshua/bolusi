/**
 * TransferDetail: one Kiriman's page on the phone (transfers/transfer-page.ts says what it shows and
 * offers), with the sheets its moves open.
 */
import { t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { ConfirmSheet } from '@bolusi/ui';
import { useState } from 'react';

import { RecordScreen } from '../../../screen-kit/screens/record-view.js';
import type { ScreenChrome } from '../../../screen-kit/screens/views.js';
import type { DocumentPrinter } from '../../../screen-kit/index.js';
import { ti, type InventoryKey } from '../../i18n.js';
import { damageLines } from '../../transfers/damage-view.js';
import type {
  TransferArrivalRow,
  TransferDamageRow,
  TransferDetailRow,
} from '../../transfers/queries.js';
import type { ShippingPriceRow } from '../../transfers/shipping-price-queries.js';
import type { TransferMove } from '../../transfers/transfer-page.js';
import { useTransferPage } from '../../transfers/use-transfer-page.js';
import { DamagePhotoViewer } from './DamagePhoto.js';
import { LinePriceSheet } from './ShippingPrices.js';

export interface TransferDetailProps {
  readonly transferId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onReceive: (transfer: TransferDetailRow) => void;
  /** Say who pays for pieces that came in broken (the sending owner). */
  readonly onDecide: (transfer: TransferDetailRow) => void;
  readonly onSettle: (transfer: TransferDetailRow) => void;
  /** Void the newest arrival here that still stands, recorded by mistake (owners). */
  readonly onVoidArrival: (transfer: TransferDetailRow, arrival: TransferArrivalRow) => void;
  /** Note how it travels (the sender). */
  readonly onTrack: (transfer: TransferDetailRow) => void;
  /** What the last step did ("Barang dikirim."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
  readonly printer: DocumentPrinter | null;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function TransferDetail({
  transferId,
  chrome,
  onBack,
  onReceive,
  onDecide,
  onSettle,
  onVoidArrival,
  onTrack,
  notice,
  onClearNotice,
  printer,
  hideBack = false,
  testID = 'inventory.transfer',
}: TransferDetailProps): React.JSX.Element {
  const { query, transfer, page, runner, reload, shown, say, printPackingList, cancel, withdraw } =
    useTransferPage({ transferId, notice, onClearNotice, printer });
  const [cancelling, setCancelling] = useState(false);
  const [withdrawing, setWithdrawing] = useState<TransferDamageRow | null>(null);
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const [pricing, setPricing] = useState<ShippingPriceRow | null>(null);
  const move = (to: TransferMove): void => {
    if (transfer === undefined) return;
    switch (to.kind) {
      case 'receive':
        return onReceive(transfer);
      case 'decide':
        return onDecide(transfer);
      case 'withdrawDamage':
        return setWithdrawing(to.damage);
      case 'damagePhoto':
        return setPhoto(to.photo);
      case 'settle':
        return onSettle(transfer);
      case 'track':
        return onTrack(transfer);
      case 'voidArrival':
        return onVoidArrival(transfer, to.arrival);
      case 'price':
        return setPricing(to.price);
      case 'packingList':
        return printPackingList(transfer);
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
      notice={shown}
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
        ) : photo !== null ? (
          <DamagePhotoViewer
            photo={photo}
            about={transfer.transferNumber}
            onClose={() => setPhoto(null)}
            testID={`${testID}.photo`}
          />
        ) : withdrawing !== null ? (
          <ConfirmSheet
            title={ti('inventory.transfer.broken.withdrawTitle')}
            message={ti('inventory.transfer.broken.withdrawMessage', {
              lines: damageLines(withdrawing),
            })}
            confirmLabel={ti('inventory.transfer.broken.withdraw')}
            tone="destructive"
            onConfirm={() => {
              setWithdrawing(null);
              withdraw(transfer, withdrawing);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setWithdrawing(null)}
            testID={`${testID}.withdrawConfirm`}
          />
        ) : cancelling ? (
          <ConfirmSheet
            title={ti('inventory.transfer.cancel.title')}
            message={ti(
              transfer.place === 'rusak'
                ? 'inventory.transfer.rusak.cancel'
                : 'inventory.transfer.cancel.message',
            )}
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
