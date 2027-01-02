/**
 * MethodPicker — how a payment came in, the same wherever money is taken on the counter PC (a DP, a
 * handover, a sale, a debt): each method by its picture, then which one of several, under it on the
 * same left edge.
 */
import { PictureChoice, Segmented } from '@bolusi/ui-web';
import { Banknote, CreditCard, Landmark, PiggyBank, QrCode, type LucideIcon } from 'lucide-react';

import { tm } from '../i18n.js';
import type { MethodChoices, PaymentMethodKind } from '../payment-entry.js';

const METHOD_ICON: Readonly<Record<PaymentMethodKind, LucideIcon>> = {
  cash: Banknote,
  qris: QrCode,
  edc: CreditCard,
  transfer: Landmark,
  deposit: PiggyBank,
};

export function MethodPicker({
  choices: { methods, chosen, which },
  onPick,
  testId,
}: {
  readonly choices: MethodChoices;
  readonly onPick: (account: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        {/* The control carries the same words as its name. */}
        <p aria-hidden className="question">
          {tm('money.pay.method')}
        </p>
        <PictureChoice
          label={tm('money.pay.method')}
          options={methods.map(({ account, kind, label }) => ({
            value: account,
            icon: METHOD_ICON[kind],
            label,
          }))}
          value={chosen}
          onChange={onPick}
          testId={`${testId}.methods`}
        />
      </div>
      {which === null ? null : (
        <div className="flex flex-col gap-1">
          <p aria-hidden className="question">
            {which.label}
          </p>
          <Segmented
            label={which.label}
            options={which.options.map((one) => ({ value: one.account, label: one.label }))}
            value={which.chosen}
            onChange={onPick}
            testId={`${testId}.which`}
          />
        </div>
      )}
    </div>
  );
}
