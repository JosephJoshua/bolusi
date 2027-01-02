/**
 * MethodPicker — how a payment came in, the same wherever money is taken on the counter PC (a DP, a
 * handover, a sale, a debt): each method by its picture, then which one of several by its full name,
 * however many QRIS codes the store has.
 */
import { PictureChoice } from '@bolusi/ui-web';
import { Banknote, CreditCard, Landmark, PiggyBank, QrCode, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { PickList } from '../../screen-kit/desktop/pick-list.js';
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
  rest = false,
  aside,
  testId,
}: {
  readonly choices: MethodChoices;
  readonly onPick: (account: string) => void;
  /** Another payment after the first: it asks how the rest is paid. */
  readonly rest?: boolean | undefined;
  /** At the end of the question's line, such as the key that leads here. */
  readonly aside?: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  const question = tm(rest ? 'money.pay.methodRest' : 'money.pay.method');
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        {/* The control carries the same words as its name. */}
        <div className="flex items-center justify-between gap-3">
          <p aria-hidden className="question">
            {question}
          </p>
          {aside}
        </div>
        <PictureChoice
          label={question}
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
          <PickList
            // A list of its own for each way to pay, so a search never carries over.
            key={chosen}
            label={which.label}
            options={which.options.map((one) => ({ id: one.account, title: one.label }))}
            value={which.chosen}
            onChange={onPick}
            inPage
            searchHint={tm('money.pay.which.search')}
            testId={`${testId}.which`}
          />
        </div>
      )}
    </div>
  );
}
