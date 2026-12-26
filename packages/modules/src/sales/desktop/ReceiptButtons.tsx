// "Cetak struk", "Kirim struk" and the full pages beside them ("Cetak faktur") on the counter
// PC, under the sale just saved and on a sale opened from Riwayat penjualan. WhatsApp opens on the customer's number; without one the
// receipt is copied to paste in by hand. A print that cannot go out says why, with the way to
// this PC's printer settings when that is the fix.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { Banner, Button } from '@bolusi/ui-web';
import { FileDown, FileText, Printer, Send, Truck } from 'lucide-react';
import { useState } from 'react';

import { whatsAppUrl } from '../../shared/whatsapp.js';
import { tsales } from '../i18n.js';
import type { PaperActions, PrinterKind } from '../paper-output.js';

export function ReceiptButtons({
  receipt,
  onOpenSettings,
  testId,
}: {
  readonly receipt: PaperActions;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const [sendFailed, setSendFailed] = useState(false);
  const send = (): void => {
    const message = receipt.message;
    if (message === null) return;
    setSendFailed(false);
    if (message.number !== null) {
      openLink(whatsAppUrl(message.number, message.text));
      return;
    }
    navigator.clipboard.writeText(message.text).then(
      () => receipt.say(tsales('sales.receipt.copied')),
      () => setSendFailed(true),
    );
  };
  const problem = receipt.problem ?? (sendFailed ? tsales('sales.receipt.sendFailed') : null);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {receipt.canPrint ? (
          <Button
            label={tsales(receipt.printed ? 'sales.receipt.printAgain' : 'sales.receipt.print')}
            icon={Printer}
            variant="secondary"
            onClick={receipt.print}
            busy={receipt.printing}
            disabled={!receipt.ready}
            className="flex-1"
            data-testid={`${testId}.print`}
          />
        ) : null}
        <Button
          label={tsales('sales.receipt.send')}
          icon={Send}
          variant="secondary"
          onClick={send}
          disabled={receipt.message === null}
          className="flex-1"
          data-testid={`${testId}.send`}
        />
      </div>
      {receipt.pages.length === 0 ? null : (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {receipt.pages.map((page) => (
            <Button
              key={page.key}
              edge="start"
              label={page.label}
              icon={page.kind === 'pdf' ? FileDown : page.key === 'delivery' ? Truck : FileText}
              variant="text"
              size="sm"
              onClick={page.print}
              busy={page.printing}
              disabled={!page.ready}
              data-testid={`${testId}.${page.key}`}
            />
          ))}
        </div>
      )}
      {problem !== null ? (
        <div data-testid={`${testId}.receiptProblem`}>
          <Banner
            tone="danger"
            message={problem}
            action={
              receipt.problem !== null && onOpenSettings !== undefined ? (
                <Button
                  edge="start"
                  label={tsales('sales.receipt.openSettings')}
                  size="sm"
                  variant="text"
                  onClick={() => onOpenSettings(receipt.problemPrinter)}
                  data-testid={`${testId}.openSettings`}
                />
              ) : undefined
            }
          />
        </div>
      ) : receipt.note !== null ? (
        <p className="text-small text-text-muted" data-testid={`${testId}.note`}>
          {receipt.note}
        </p>
      ) : null}
    </>
  );
}
