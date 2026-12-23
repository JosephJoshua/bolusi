// The cart's discount on the counter PC, the phone's `DiscountSection` drawn for the cart pane:
// "Beri diskon" opens an amount and a reason; within the seller's own limit it comes off at once,
// beyond it "Minta persetujuan" asks an owner or a Manajer. The rules live in `useSaleDiscount`.
import { formatMoney } from '@bolusi/i18n';
import { Button, TextField } from '@bolusi/ui-web';
import { Percent } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import { roundingText } from '../cash-rounding.js';
import { paketLabel } from '../paket-copy.js';
import { discountStatusLine, pendingDiscount } from '../sale-discount.js';
import type { Sale } from '../sale.js';

export function DiscountPanel({
  sale,
  opened,
  onOpen,
  onClose,
  testId,
}: {
  readonly sale: Sale;
  readonly opened: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const { discount } = sale;
  const panel = useRef<HTMLDivElement>(null);
  // Once the discount needs asking, its status may be below the pane's fold: brought into view.
  const asking = discount.status === 'ask' || discount.status === 'rejected';
  useEffect(() => {
    if (asking) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [asking]);
  if (sale.lines.length === 0) return null;
  // A cart whose QR is open is rung up as it was opened: its discount stays as it is.
  const locked = sale.heldByQr;
  if (discount.status === 'none' && !opened) {
    if (locked) return null;
    return (
      <div className="pb-2">
        <Button
          edge="start"
          label={tsales('sales.discount.open')}
          icon={Percent}
          variant="text"
          size="sm"
          onClick={onOpen}
          data-testid={`${testId}.open`}
        />
      </div>
    );
  }
  // Asked or approved, the discount stands as it is; "Hapus diskon" starts again.
  const fixed = locked || discount.settled;
  const line = discountStatusLine(discount);
  return (
    <div
      ref={panel}
      className="flex flex-col gap-2 border-t border-border py-3"
      data-testid={testId}
    >
      <div className="flex items-baseline justify-between gap-2 overflow-x-clip">
        <p className="text-small font-semibold text-text">{tsales('sales.discount.title')}</p>
        {locked ? null : (
          <Button
            edge="end"
            label={tsales('sales.discount.remove')}
            variant="text"
            size="sm"
            onClick={() => {
              discount.clear();
              onClose();
            }}
            data-testid={`${testId}.remove`}
          />
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <MoneyField
          label={tsales('sales.discount.amount')}
          value={discount.draft.amount}
          onChange={discount.setAmount}
          max={MAX_SELL_PRICE}
          prefix={tsales('sales.amount.currency')}
          disabled={fixed}
          autoFocus={opened && discount.draft.amount === null}
          data-testid={`${testId}.amount`}
        />
        <TextField
          label={tsales('sales.discount.reason')}
          placeholder={tsales('sales.discount.reasonPlaceholder')}
          value={discount.draft.reason}
          onChange={(event) => discount.setReason(event.target.value)}
          disabled={fixed}
          data-testid={`${testId}.reason`}
        />
      </div>
      {line === null ? null : (
        <p
          className={
            line.tone === 'warning'
              ? 'text-small font-semibold text-warning'
              : 'text-small text-text-muted'
          }
          data-testid={`${testId}.status`}
        >
          {line.text}
        </p>
      )}
    </div>
  );
}

/** "Subtotal", each paket's saving, "Diskon" and "Pembulatan" above the total, once any applies. */
export function DiscountRows({
  sale,
  testId,
}: {
  readonly sale: Pick<Sale, 'gross' | 'discount' | 'rounding' | 'roundingStep' | 'pakets'>;
  readonly testId: string;
}): React.JSX.Element | null {
  const pending = pendingDiscount(sale.discount);
  if (
    (sale.discount.applied === 0 &&
      pending === 0 &&
      sale.rounding === 0 &&
      sale.pakets.length === 0) ||
    sale.gross === null
  ) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1 pb-3 pt-3 text-body">
      <div className="flex justify-between gap-2" data-testid={`${testId}.subtotal`}>
        <span className="text-text-muted">{tsales('sales.receipt.subtotal')}</span>
        <span className="tabular text-text">{formatMoney(sale.gross)}</span>
      </div>
      {sale.pakets.map((paket) => (
        <div
          key={paket.paketId}
          className="flex justify-between gap-2"
          data-testid={`${testId}.paket.${paket.paketId}`}
        >
          <span className="min-w-0 text-text-muted">{paketLabel(paket)}</span>
          <span className="tabular text-text">{`−${formatMoney(paket.saving * paket.count)}`}</span>
        </div>
      ))}
      {sale.discount.applied > 0 ? (
        <div className="flex justify-between gap-2" data-testid={`${testId}.discount`}>
          <span className="text-text-muted">{tsales('sales.receipt.discount')}</span>
          <span className="tabular text-text">{`−${formatMoney(sale.discount.applied)}`}</span>
        </div>
      ) : null}
      {pending > 0 ? (
        <div className="flex justify-between gap-2" data-testid={`${testId}.discountPending`}>
          <span className="min-w-0 text-text-muted">{tsales('sales.discount.pendingRow')}</span>
          <span className="tabular text-text-muted">{`(−${formatMoney(pending)})`}</span>
        </div>
      ) : null}
      {sale.rounding !== 0 ? (
        <div className="flex justify-between gap-2" data-testid={`${testId}.rounding`}>
          <span className="min-w-0 text-text-muted">
            {tsales('sales.receipt.rounding')}
            <span className="block text-small">
              {tsales('sales.rounding.detail', { step: formatMoney(sale.roundingStep) })}
            </span>
          </span>
          <span className="tabular text-text">{roundingText(sale.rounding)}</span>
        </div>
      ) : null}
    </div>
  );
}
