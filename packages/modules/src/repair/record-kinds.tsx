// Every record a screen may name, and the place that opens it: a servisan's customer, a Kas line's
// supplier, a pay line's servisan. The apps say which places the person here has and how each kind
// opens (`recordOpener`); a record of any other kind stays plain text.
import { MOVEMENT_RECORD } from '../inventory/constants.js';
import {
  inventorySearchSources,
  ITEM_RECORD_KIND,
  TRANSFER_RECORD_KIND,
  transferCardSources,
} from '../inventory/everywhere.js';
import { DEPOSIT_DOCUMENT_KIND } from '../money/constants.js';
import { buysParts, opensBills } from '../purchasing/constants.js';
import {
  BILL_RECORD_KIND,
  billCardSources,
  ORDER_RECORD_KIND,
  purchasingSearchSources,
  SUPPLIER_RECORD_KIND,
} from '../purchasing/everywhere.js';
import { SALES_DOCUMENT_KIND } from '../sales/constants.js';
import { QUOTE_RECORD_KIND, quoteSearchSources, salesSearchSources } from '../sales/everywhere.js';
import type { SalesRuntime } from '../sales/runtime.js';
import type { SearchSource } from '../screen-kit/everywhere.js';
import { PERSON_RECORD_KIND, type RecordOpener } from '../screen-kit/record-opener.js';
import {
  BOOKING_RECORD_KIND,
  CUSTOMER_RECORD_KIND,
  customerSearchSources,
  repairSearchSources,
} from './everywhere.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import { shows, type Place } from './place-map.js';
import type { RepairRuntime } from './runtime.js';

/** What a record opens as: the kind the app's own places know. */
export type OpenedKind =
  | typeof REPAIR_DOCUMENT_KIND
  | typeof BOOKING_RECORD_KIND
  | typeof SALES_DOCUMENT_KIND
  | typeof QUOTE_RECORD_KIND
  | typeof CUSTOMER_RECORD_KIND
  | typeof ITEM_RECORD_KIND
  | typeof TRANSFER_RECORD_KIND
  | typeof ORDER_RECORD_KIND
  | typeof SUPPLIER_RECORD_KIND
  | typeof BILL_RECORD_KIND
  | typeof PERSON_RECORD_KIND
  | typeof MOVEMENT_RECORD.supplierReturn
  | typeof MOVEMENT_RECORD.opname;

/** The places that keep records, by what each needs. */
type Keeper =
  | 'repair'
  | 'bookings'
  | 'sales'
  | 'quotes'
  | 'customers'
  | 'items'
  | 'transfers'
  | 'counts'
  | 'buys'
  | 'bills'
  | 'pay';

/** Each kind a record may be named under (a stock movement, a money document), and what it opens as. */
const OPENS: Readonly<Record<string, readonly [Keeper, OpenedKind]>> = {
  [REPAIR_DOCUMENT_KIND]: ['repair', REPAIR_DOCUMENT_KIND],
  [MOVEMENT_RECORD.ticket]: ['repair', REPAIR_DOCUMENT_KIND],
  [BOOKING_RECORD_KIND]: ['bookings', BOOKING_RECORD_KIND],
  [SALES_DOCUMENT_KIND]: ['sales', SALES_DOCUMENT_KIND],
  [MOVEMENT_RECORD.sale]: ['sales', SALES_DOCUMENT_KIND],
  // A warranty claim opens the sale its piece was bought on.
  [MOVEMENT_RECORD.warranty]: ['sales', SALES_DOCUMENT_KIND],
  [QUOTE_RECORD_KIND]: ['quotes', QUOTE_RECORD_KIND],
  [CUSTOMER_RECORD_KIND]: ['customers', CUSTOMER_RECORD_KIND],
  // A Titipan's document is the customer it is kept for.
  [DEPOSIT_DOCUMENT_KIND]: ['customers', CUSTOMER_RECORD_KIND],
  [ITEM_RECORD_KIND]: ['items', ITEM_RECORD_KIND],
  [TRANSFER_RECORD_KIND]: ['transfers', TRANSFER_RECORD_KIND],
  [MOVEMENT_RECORD.transfer]: ['transfers', TRANSFER_RECORD_KIND],
  [MOVEMENT_RECORD.opname]: ['counts', MOVEMENT_RECORD.opname],
  [ORDER_RECORD_KIND]: ['buys', ORDER_RECORD_KIND],
  [SUPPLIER_RECORD_KIND]: ['buys', SUPPLIER_RECORD_KIND],
  // A delivery opens the order it was received on.
  [MOVEMENT_RECORD.receipt]: ['buys', ORDER_RECORD_KIND],
  [MOVEMENT_RECORD.supplierReturn]: ['buys', MOVEMENT_RECORD.supplierReturn],
  // What the supplier answered opens the return it answered.
  [MOVEMENT_RECORD.returnReplaced]: ['buys', MOVEMENT_RECORD.supplierReturn],
  [MOVEMENT_RECORD.returnRefused]: ['buys', MOVEMENT_RECORD.supplierReturn],
  [MOVEMENT_RECORD.returnCancelled]: ['buys', MOVEMENT_RECORD.supplierReturn],
  [BILL_RECORD_KIND]: ['bills', BILL_RECORD_KIND],
  [PERSON_RECORD_KIND]: ['pay', PERSON_RECORD_KIND],
};

type Opened = { readonly kind: OpenedKind; readonly id: string; readonly at: number };

/** Which places keep records for this person here (`placeMap`). */
function keepersOf(
  places: readonly Place[],
  { purchasing }: Pick<RepairRuntime, 'purchasing'>,
): Readonly<Record<Keeper, boolean>> {
  const orders = shows(places, 'items', 'orders');
  return {
    repair: shows(places, 'repair'),
    bookings: shows(places, 'repair', 'bookings'),
    sales: shows(places, 'sell', 'history'),
    quotes: shows(places, 'sell', 'quotes'),
    customers: shows(places, 'sell', 'customers'),
    items: shows(places, 'items', 'stock'),
    transfers: shows(places, 'items', 'transfers'),
    counts: shows(places, 'items', 'opname'),
    buys: orders && buysParts(purchasing),
    bills: orders && opensBills(purchasing),
    pay: shows(places, 'team', 'pay'),
  };
}

/** The one search over every place shown here: it finds the records those places open. */
export function everywhereSources(
  places: readonly Place[],
  repair: RepairRuntime,
  sales: SalesRuntime | null,
): readonly SearchSource[] {
  const has = keepersOf(places, repair);
  const { inventory, purchasing } = repair;
  return [
    ...(has.repair ? repairSearchSources(repair) : []),
    ...(has.customers ? customerSearchSources(repair) : []),
    ...(has.sales && sales !== null ? salesSearchSources(sales) : []),
    ...(has.quotes && sales !== null ? quoteSearchSources(sales) : []),
    ...(has.items && inventory !== undefined ? inventorySearchSources(inventory) : []),
    ...(has.transfers && inventory !== undefined ? transferCardSources(inventory) : []),
    ...(has.buys && purchasing !== undefined ? purchasingSearchSources(purchasing) : []),
    ...(has.bills && purchasing !== undefined ? billCardSources(purchasing) : []),
  ];
}

/** The modules asked which record another one belongs to: a delivery's order, a claim's sale. */
interface Owners {
  readonly purchasing?: RepairRuntime['purchasing'];
  readonly sales?: SalesRuntime | null | undefined;
}

/** The record that opens for one that has no page of its own, or null where it is not kept here. */
async function ownerOf(
  kind: string,
  id: string,
  at: number,
  { purchasing, sales }: Owners,
): Promise<{ readonly id: string; readonly at: number } | null> {
  switch (kind) {
    case MOVEMENT_RECORD.receipt: {
      const order = (await purchasing?.query('receiptOrders', { receiptIds: [id] }))?.rows[0];
      return order === undefined ? null : { id: order.orderId, at };
    }
    case MOVEMENT_RECORD.returnReplaced:
    case MOVEMENT_RECORD.returnRefused:
    case MOVEMENT_RECORD.returnCancelled: {
      const answered = (await purchasing?.query('answeredReturn', { answerId: id }))?.rows[0];
      return answered === undefined ? null : { id: answered.returnId, at };
    }
    case MOVEMENT_RECORD.warranty: {
      const sale = (await sales?.query('claimedSale', { claimId: id }))?.rows[0];
      return sale === undefined ? null : { id: sale.saleId, at: sale.soldAt };
    }
    default:
      return null;
  }
}

const OWNED: readonly string[] = [
  MOVEMENT_RECORD.receipt,
  MOVEMENT_RECORD.returnReplaced,
  MOVEMENT_RECORD.returnRefused,
  MOVEMENT_RECORD.returnCancelled,
  MOVEMENT_RECORD.warranty,
];

/** What opens the records of the places this person has here. */
export function recordOpener(
  places: readonly Place[],
  owners: Owners,
  open: (record: Opened) => void,
): RecordOpener {
  const has = keepersOf(places, owners);
  return {
    kinds: Object.entries(OPENS).flatMap(([kind, [keeper]]) => (has[keeper] ? [kind] : [])),
    open: ({ kind, id, at }) => {
      const opens = OPENS[kind];
      if (opens === undefined) return;
      if (OWNED.includes(kind)) {
        void ownerOf(kind, id, at, owners)
          .then((owner) => {
            if (owner !== null) open({ kind: opens[1], ...owner });
          })
          .catch(() => undefined);
      } else open({ kind: opens[1], id, at });
    },
  };
}
