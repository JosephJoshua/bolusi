// "Cetak struk", "Kirim struk" and the full pages beside them ("Cetak faktur") on the counter
// PC, under the sale just saved and on a sale opened from Riwayat penjualan. WhatsApp opens on the customer's number; without one the
// receipt is copied to paste in by hand. A print that cannot go out says why, with the way to
// this PC's printer settings when that is the fix.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { Banner, Button } from '@bolusi/ui-web';
import { FileDown, FileText, type LucideIcon, Printer, Send, Truck } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { whatsAppUrl } from '../../shared/whatsapp.js';
import { tsales } from '../i18n.js';
import type { PaperActions, PrinterKind } from '../paper-output.js';
import { MoreMenu } from '../../screen-kit/desktop/more-menu.js';

/** "Kirim" of a paper: WhatsApp on the customer's number, or its words copied. */
export function useSendPaper(receipt: PaperActions): {
  readonly send: () => void;
  readonly failed: boolean;
} {
  const [failed, setFailed] = useState(false);
  const send = (): void => {
    const message = receipt.message;
    if (message === null) return;
    setFailed(false);
    if (message.number !== null) {
      openLink(whatsAppUrl(message.number, message.text));
      return;
    }
    navigator.clipboard.writeText(message.text).then(
      () => receipt.say(tsales('sales.receipt.copied')),
      () => setFailed(true),
    );
  };
  return { send, failed };
}

/** Why a paper did not go out, or what became of it. */
export function PaperOutcome({
  receipt,
  sendFailed,
  onOpenSettings,
  testId,
}: {
  readonly receipt: PaperActions;
  readonly sendFailed: boolean;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element | null {
  const problem = receipt.problem ?? (sendFailed ? tsales('sales.receipt.sendFailed') : null);
  if (problem === null) {
    return receipt.note === null ? null : (
      <p className="text-small text-text-muted" data-testid={`${testId}.note`}>
        {receipt.note}
      </p>
    );
  }
  return (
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
  );
}

/** The icon of one of a sale's page papers. */
export function paperIcon(page: PaperActions['pages'][number]): LucideIcon {
  return page.kind === 'pdf' ? FileDown : page.key === 'delivery' ? Truck : FileText;
}

/** Everything to print or send of what was just saved: two buttons to a row, equal unless a name needs more. */
export function PaperButtons({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[repeat(2,minmax(max-content,1fr))] gap-2 [&_svg]:shrink-0 [&>*:last-child:nth-child(odd)]:col-span-2">
      {children}
    </div>
  );
}

export function ReceiptButtons({
  receipt,
  onOpenSettings,
  testId,
}: {
  readonly receipt: PaperActions;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const { send, failed } = useSendPaper(receipt);
  return (
    <>
      <PaperButtons>
        {receipt.canPrint ? (
          <Button
            label={tsales(receipt.printed ? 'sales.receipt.printAgain' : 'sales.receipt.print')}
            icon={Printer}
            variant="secondary"
            onClick={receipt.print}
            busy={receipt.printing}
            disabled={!receipt.ready}
            data-testid={`${testId}.print`}
          />
        ) : null}
        <Button
          label={tsales('sales.receipt.send')}
          icon={Send}
          variant="secondary"
          onClick={send}
          disabled={receipt.message === null}
          data-testid={`${testId}.send`}
        />
      </PaperButtons>
      {/* A faktur or surat jalan is rarely asked for: under "Lainnya", as on a past sale. */}
      {receipt.pages.length === 0 ? null : (
        <div className="flex justify-end">
          <MoreMenu
            size="sm"
            items={receipt.pages.map((page) => ({
              key: page.key,
              label: page.label,
              icon: paperIcon(page),
              disabled: !page.ready || page.printing,
              onSelect: page.print,
              testId: `${testId}.${page.key}`,
            }))}
            testId={`${testId}.papers`}
          />
        </div>
      )}
      <PaperOutcome
        receipt={receipt}
        sendFailed={failed}
        onOpenSettings={onOpenSettings}
        testId={testId}
      />
    </>
  );
}
