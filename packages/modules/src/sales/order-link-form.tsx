// "Link pesanan" on a customer's page, the same on the phone and the PC: their standing order link,
// sent to them by WhatsApp, and made, replaced or turned off by owner or Manajer. Each app only
// draws it.
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import { whatsAppNumber } from '../shared/whatsapp.js';

import { SALES_PERMISSION } from './constants.js';
import type { CustomerRow } from './customers.js';
import { tsales } from './i18n.js';
import { displayOrderCode, orderLink } from './order-link.js';
import { useSalesRuntime } from './runtime.js';

export type OrderLinkState =
  /** The customer has no number: a link needs one, so the store can send it. */
  | 'needsPhone'
  /** No link yet, or it was turned off. */
  | 'off'
  | 'on';

export interface OrderLinkForm {
  readonly runner: ActionRunner;
  readonly state: OrderLinkState;
  /** Owner and Manajer: make, replace and turn off. Anyone who sells may send it. */
  readonly canManage: boolean;
  /** The link as the customer opens it; null while off or where this app knows no site. */
  readonly url: string | null;
  /** The code in groups, for reading aloud over the phone. */
  readonly code: string | null;
  /** The message to the customer's WhatsApp; null while off. */
  readonly message: { readonly text: string; readonly number: string | null } | null;
  /** Makes their link, or a new one in place of the old (the old one stops working). */
  readonly make: (onDone?: () => void) => void;
  readonly turnOff: (onDone?: () => void) => void;
}

/** Null while the customer is still being read: nothing to show or change yet. */
export function useOrderLinkForm(
  customer: Pick<CustomerRow, 'id' | 'name' | 'phone' | 'orderCode'> | null,
): OrderLinkForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const code = customer?.orderCode ?? null;
  const site = runtime.site ?? null;
  const url = code === null || site === null ? null : orderLink(site, code);
  const set = (on: boolean, onDone?: () => void): void => {
    if (customer === null) return;
    void runner
      .run(() => runtime.run('setOrderLink', { customerId: customer.id, on }))
      .then((result) => {
        if (result !== undefined) onDone?.();
      });
  };
  return {
    runner,
    state: (customer?.phone ?? null) === null ? 'needsPhone' : code === null ? 'off' : 'on',
    canManage: runtime.hasPermission(SALES_PERMISSION.setCustomerCategory),
    url,
    code: code === null ? null : displayOrderCode(code),
    message:
      url === null || customer === null
        ? null
        : {
            text: tsales('sales.orderLink.message', { name: customer.name, url }),
            number: whatsAppNumber(customer.phone),
          },
    make: (onDone) => set(true, onDone),
    turnOff: (onDone) => set(false, onDone),
  };
}
