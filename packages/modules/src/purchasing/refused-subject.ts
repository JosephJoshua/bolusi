// How a refused change names what it was about in the sync problems list.
import { tp } from './i18n.js';

/** "Pesanan PO-K7Q-0012" */
export const refusedOrderSubject = (number: string): string =>
  tp('purchasing.refused.order', { number });

/** "Tagihan TG-K7Q-0012" */
export const refusedBillSubject = (number: string): string =>
  tp('purchasing.refused.bill', { number });

/** "Retur RT-K7Q-0007" */
export const refusedReturnSubject = (number: string): string =>
  tp('purchasing.refused.return', { number });
