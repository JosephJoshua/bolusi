// The made-up store's refused intake and sale (`?refused=1`), for "Isi lagi" on Status data.
import { REPAIR_OP } from './constants.js';
import { emptyIntakeDraft } from './flows.js';
import type { Refill } from './refused-intake.js';
import { SALES_OP } from '../sales/constants.js';

export function demoRefused(search: string): boolean {
  return new URLSearchParams(search).get('refused') === '1';
}

const INTAKE_OP = 'op-refused-intake';
const SALE_OP = 'op-refused-sale';

/** As Status data lists them, the last to one that can no longer be filled in. */
export function demoRefusedRows(now: number) {
  const row = (opId: string, type: string, minutes: number, subject: string) => ({
    opId,
    type,
    at: now - minutes * 60_000,
    rejectionCode: 'CLOCK_AHEAD',
    rejectionReason: 'timestamp is ahead of the server clock',
    subject,
    refill: true,
  });
  return [
    row(INTAKE_OP, REPAIR_OP.ticketOpened, 12, 'Servisan K7Q-0051 untuk Yohanis Wenda'),
    row(SALE_OP, SALES_OP.saleRecorded, 25, 'Penjualan J-K7Q-0019 · Rp 760.000'),
    row('op-refused-old', SALES_OP.saleRecorded, 90, 'Penjualan J-K7Q-0012 · Rp 35.000'),
  ];
}

export function demoRefill(
  opId: string,
  glass: { readonly id: string; readonly name: string } | null,
): Refill | null {
  if (opId === INTAKE_OP) {
    const empty = emptyIntakeDraft();
    return {
      kind: 'intake',
      draft: {
        ...empty,
        ticketId: 't-refused',
        customer: { kind: 'new', name: 'Yohanis Wenda', phone: '0812-4455-6677' },
        device: { ...empty.device, brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam' },
        complaint: 'Layar retak, sentuhan tidak responsif',
      },
    };
  }
  if (opId !== SALE_OP || glass === null) return null;
  return {
    kind: 'sale',
    cart: {
      key: 'refused-sale',
      customer: null,
      lines: [{ itemId: glass.id, name: glass.name, qty: 2, onHand: null }],
      refused: true,
      saleId: '01920000-0000-7000-8000-00000000fe01',
      discount: null,
      bon: null,
      exchange: null,
      quoteId: null,
      usualPrices: false,
      orderId: null,
      servedBy: null,
      total: null,
      rungAt: null,
      removed: [],
      heldAt: null,
    },
  };
}
