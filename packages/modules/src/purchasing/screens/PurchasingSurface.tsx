/**
 * PurchasingSurface — "Belanja": this store's orders to suppliers and everything reached from them
 * (an order, a new one or a draft being finished, picking its parts, receiving what arrived, the
 * suppliers, and for owners the suppliers' bills), as local navigation like PartsSurface: the
 * Belanja section of the Barang place. The
 * order being written lives here, so a trip to pick a part or add a supplier comes back to it.
 * While anything is open it publishes a `PlaceStep`, so back closes the open step first.
 */
import { EmptyState, ListDetail, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { leaveStep } from '../../screen-kit/screens/leave-step.js';
import {
  type DiscardGuard,
  type PlaceOpen,
  type PlaceStep,
  type RecordOpener,
  useDoneNote,
  useToast,
  usePlaceOpen,
  useToastScope,
} from '../../screen-kit/index.js';
import { useListFilterStep, useListNarrowing } from '../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { RestockStep } from './RestockStep.js';
import {
  EMPTY_ORDER,
  addLine,
  draftChanged,
  draftOf,
  fromNota,
  type OrderDraft,
} from '../order-form.js';
import { fillOrderFromNota, useNotaOrderOffered } from '../nota-order-fill.js';
import type { OrderDetailRow, ReceiptCostRow, ReceiptRow, SupplierRow } from '../queries.js';
import {
  EMPTY_BILL,
  addBillLine,
  billDraftChanged,
  billDraftOf,
  type BelanjaTab,
  type BillDraft,
} from '../bills/bill-form.js';
import type { BillDetailRow, BillListFilter } from '../bills/queries.js';
import type { PaymentRow } from '../payments/queries.js';
import { BillDetail, VoidBillStep } from './BillDetail.js';
import {
  ConsignmentPayStep,
  GudangPayStep,
  PayStep,
  VoidGudangPaymentStep,
  VoidPaymentStep,
} from './PayStep.js';
import {
  ConsignmentReportStep,
  ConsignmentVisitStep,
  type ConsignmentTask,
} from './ConsignmentScreens.js';
import { GudangAccount } from './GudangAccount.js';
import type { GudangAccountRow, GudangPaymentRow } from '../gudang/queries.js';
import { usePurchasingRuntime, type GudangChoice } from '../runtime.js';
import { BillForm } from './BillForm.js';
import { PriceStep } from './PriceStep.js';
import { OrderDetail, VoidReceiptStep } from './OrderDetail.js';
import { useInventoryRuntime } from '../../inventory/runtime.js';
import { billDraftForOrder } from '../bills/open-bill.js';
import { overReturnFor } from '../over-orders.js';
import { PickPartStep } from '../../inventory/screens/PickPartStep.js';
import { PartForm } from '../../inventory/screens/PartForm.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { NotaOrderStep } from './NotaOrderStep.js';
import { OrderForm } from './OrderForm.js';
import { OrderList } from './OrderList.js';
import { ReceiveStep } from './ReceiveStep.js';
import { SupplierRefundStep } from './RefundStep.js';
import { SupplierForm, SupplierPickStep } from './SupplierScreens.js';
import { SupplierPage } from './SupplierPage.js';
import { ClaimGroupScreen, ClaimListScreen, ShippingStep } from './ClaimScreens.js';
import {
  ReturnDetail,
  ReturnForm,
  SettleReturnStep,
  UndoReturnStep,
  VoidCreditStep,
} from './ReturnScreens.js';
import type { ReturnShippingRow } from '../claims/queries.js';
import type { ReturnUndo } from '../actions.js';
import type { ReturnCreditRow, ReturnDetailRow } from '../returns/queries.js';
import {
  EMPTY_RETURN,
  addReturnLine,
  returnChanged,
  setReturnSupplier,
  type ReturnDraft,
} from '../returns/return-form.js';

/** The order form open: new, or a draft; what it started from tells a back press what it loses. */
interface Writing {
  readonly orderId?: string | undefined;
  readonly from: OrderDraft;
}

/** The bill form open: new (from an order, or on its own), or a bill being corrected. */
interface BillWriting {
  readonly billId?: string | undefined;
  /** Where back leads: the order it was opened from, or the list. */
  readonly orderId?: string | undefined;
  readonly from: BillDraft;
}

type View =
  | { readonly kind: 'list' }
  | {
      readonly kind: 'order';
      readonly orderId: string;
      /** Placed from the form just now: sending it to the supplier leads. */
      readonly justPlaced?: boolean;
    }
  | { readonly kind: 'bill'; readonly billId: string }
  | { readonly kind: 'billForm' }
  | { readonly kind: 'billPick' }
  | { readonly kind: 'billSupplier' }
  | { readonly kind: 'billSupplierForm' }
  | { readonly kind: 'billVoid'; readonly bill: BillDetailRow }
  | { readonly kind: 'billPay'; readonly bill: BillDetailRow }
  | {
      readonly kind: 'paymentVoid';
      readonly bill: BillDetailRow;
      readonly payment: PaymentRow;
    }
  | { readonly kind: 'gudang'; readonly gudang: GudangChoice }
  | {
      readonly kind: 'gudangPay';
      readonly gudang: GudangChoice;
      readonly account: GudangAccountRow;
    }
  | {
      readonly kind: 'gudangVoid';
      readonly gudang: GudangChoice;
      readonly payment: GudangPaymentRow;
    }
  | { readonly kind: 'form' }
  | { readonly kind: 'pick' }
  /** "Isi dari foto nota": the nota's pages read into the order being written. */
  | { readonly kind: 'formNota' }
  /** A part searched for and not on the list: added to it, then to the order. */
  | { readonly kind: 'newPart'; readonly name: string }
  | { readonly kind: 'formSupplier' }
  | { readonly kind: 'formSupplierPick' }
  | { readonly kind: 'receive'; readonly order: OrderDetailRow }
  | { readonly kind: 'receiptVoid'; readonly order: OrderDetailRow; readonly receipt: ReceiptRow }
  | { readonly kind: 'price'; readonly orderId: string; readonly line: ReceiptCostRow }
  | { readonly kind: 'return'; readonly returnId: string }
  | { readonly kind: 'returnForm' }
  | { readonly kind: 'returnPick' }
  | { readonly kind: 'returnSupplier' }
  | { readonly kind: 'returnSupplierForm' }
  /** Every supplier with parts ready to claim ("Lihat semua"). */
  | { readonly kind: 'claimList' }
  /** One supplier's parts; `fromAll` when opened from the whole list, where back returns. */
  | { readonly kind: 'claims'; readonly groupKey: string; readonly fromAll?: boolean }
  | {
      readonly kind: 'returnShipping';
      readonly row: ReturnDetailRow;
      readonly shipping: ReturnShippingRow;
    }
  | { readonly kind: 'returnSettle'; readonly row: ReturnDetailRow }
  | {
      readonly kind: 'returnUndo';
      readonly row: ReturnDetailRow;
      readonly undo: ReturnUndo;
    }
  | {
      readonly kind: 'returnVoidCredit';
      readonly row: ReturnDetailRow;
      readonly credit: ReturnCreditRow;
    }
  | { readonly kind: 'supplierPage'; readonly supplierId: string }
  | { readonly kind: 'restock' }
  | { readonly kind: 'supplier'; readonly supplier?: SupplierRow | undefined }
  | { readonly kind: 'supplierRefund'; readonly supplier: SupplierRow; readonly credit: number }
  | {
      readonly kind: 'consignment';
      readonly supplier: SupplierRow;
      readonly task: ConsignmentTask;
    };

export interface PurchasingSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Another place asks for the orders list (Perlu dicek: orders partly received). */
  readonly showOrders?: PlaceOpen<BelanjaTab> | null | undefined;
  /** Another place asks for one order (Perlu dicek: a delivery that came in over the order). */
  readonly showOrder?: PlaceOpen<string> | null | undefined;
  /** Tanya AI filled in a new order: the form opens on it, to check and place. */
  readonly showNewOrder?: PlaceOpen<OrderDraft> | null | undefined;
  /** One supplier's page (from the search across places). */
  readonly showSupplier?: PlaceOpen<string> | null | undefined;
  /** "Pesan semua" on Barang's Perlu dipesan: the restock step opens. */
  readonly showRestock?: PlaceOpen<true> | null | undefined;
  /** One return to a supplier (an item's stock history). */
  readonly showReturn?: PlaceOpen<string> | null | undefined;
  /** One supplier's parts ready to claim, by `ClaimGroup.key` (Perlu dicek). */
  readonly showClaims?: PlaceOpen<string> | null | undefined;
  /** One supplier's bill (a card in the chat). */
  readonly showBill?: PlaceOpen<string> | null | undefined;
  /** Opens the servisan or sale a part ready to claim came from. */
  readonly openRecord?: RecordOpener | undefined;
}

/** The order, bill or return a view is about, which its toasts stay with. */
function shownRecord(view: View): string | null {
  switch (view.kind) {
    case 'order':
    case 'price':
      return view.orderId;
    case 'receive':
      return view.order.id;
    case 'bill':
      return view.billId;
    case 'billVoid':
    case 'billPay':
    case 'paymentVoid':
      return view.bill.id;
    case 'return':
      return view.returnId;
    case 'gudang':
    case 'gudangPay':
    case 'gudangVoid':
      return view.gudang.id;
    case 'returnSettle':
    case 'returnVoidCredit':
    case 'returnUndo':
      return view.row.id;
    default:
      return null;
  }
}

export function PurchasingSurface({
  chrome,
  place,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  showOrders,
  showOrder,
  showNewOrder,
  showSupplier,
  showRestock,
  showReturn,
  showClaims,
  showBill,
  openRecord,
}: PurchasingSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<View>({ kind: 'list' });
  const filterStep = useListFilterStep();
  const narrowing = useListNarrowing();
  useToastScope(shownRecord(view));
  const [filter, setFilter] = useState<BelanjaTab>('open');
  const [billFilter, setBillFilter] = useState<BillListFilter>('unpaid');
  const { note: notice, say: setNotice } = useDoneNote<PurchasingKey>((key) => tp(key));
  const [writing, setWriting] = useState<Writing | null>(null);
  const [draft, setDraft] = useState<OrderDraft>(EMPTY_ORDER);
  const [billWriting, setBillWriting] = useState<BillWriting | null>(null);
  const [billDraft, setBillDraft] = useState<BillDraft>(EMPTY_BILL);
  const [returnDraft, setReturnDraft] = useState<ReturnDraft | null>(null);
  // The supplier page an order, bill or return was opened from, which back returns to.
  const [fromSupplier, setFromSupplier] = useState<string | null>(null);
  // The bill opened from its order, or just written there, and the order back returns to.
  const [fromOrder, setFromOrder] = useState<{ billId: string; orderId: string } | null>(null);
  const inventory = useInventoryRuntime();
  const runtime = usePurchasingRuntime();
  const notaOffered = useNotaOrderOffered();
  const toast = useToast();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  const closeForm = useCallback((): void => {
    const to: View =
      writing?.orderId === undefined
        ? { kind: 'list' }
        : { kind: 'order', orderId: writing.orderId };
    setWriting(null);
    setView(to);
  }, [writing]);

  // Asked for the list: an order being written stays open, as nothing typed is thrown away unasked.
  usePlaceOpen(showOrders, (next) => {
    setFilter(next);
    if (writing === null && billWriting === null && returnDraft === null) setView({ kind: 'list' });
  });
  usePlaceOpen(showOrder, (orderId) => {
    if (writing === null && billWriting === null && returnDraft === null) {
      setView({ kind: 'order', orderId });
    }
  });
  usePlaceOpen(showReturn, (returnId) => {
    if (writing === null && billWriting === null && returnDraft === null) {
      setFromSupplier(null);
      setView({ kind: 'return', returnId });
    }
  });
  usePlaceOpen(showClaims, (groupKey) => {
    if (writing === null && billWriting === null && returnDraft === null) {
      setFromSupplier(null);
      setView({ kind: 'claims', groupKey });
    }
  });
  usePlaceOpen(showBill, (billId) => {
    if (writing === null && billWriting === null && returnDraft === null) {
      setFromSupplier(null);
      setFromOrder(null);
      // Back from the bill is the Tagihan view of the list.
      setFilter('bills');
      setView({ kind: 'bill', billId });
    }
  });
  usePlaceOpen(showSupplier, (supplierId) => {
    if (writing === null && billWriting === null && returnDraft === null) {
      setFromSupplier(null);
      // Back from their page is the Supplier view of the list.
      setFilter('suppliers');
      setView({ kind: 'supplierPage', supplierId });
    }
  });

  const closeBillForm = useCallback((): void => {
    const to: View =
      billWriting?.billId !== undefined
        ? { kind: 'bill', billId: billWriting.billId }
        : billWriting?.orderId !== undefined
          ? { kind: 'order', orderId: billWriting.orderId }
          : { kind: 'list' };
    setBillWriting(null);
    setView(to);
  }, [billWriting]);

  const closeReturnForm = useCallback((): void => {
    setReturnDraft(null);
    setView({ kind: 'list' });
  }, []);

  // On a wide screen the list stays beside the open order. Writing or receiving an order is a task
  // of its own and keeps the whole screen, so a tap on the list never throws away a half-done one.
  const beside =
    view.kind === 'list' ||
    view.kind === 'order' ||
    view.kind === 'bill' ||
    view.kind === 'return' ||
    view.kind === 'claims' ||
    view.kind === 'claimList' ||
    view.kind === 'gudang' ||
    view.kind === 'supplierPage';
  const split = useListDetailSplit() && beside;

  useEffect(() => {
    if (view.kind === 'list') {
      // The list's filter step is a step of its own: back closes it, and the tabs give way.
      onRegisterPlaceStep?.(
        filterStep.close === null ? null : { back: filterStep.close, listBeside: false },
      );
      return;
    }
    const back = (): void => {
      switch (view.kind) {
        case 'order':
        case 'bill':
        case 'return':
          leaveRecord();
          return;
        case 'supplierPage':
          setFromSupplier(null);
          setView({ kind: 'list' });
          return;
        case 'restock': {
          const guard = guardRef.current;
          const close = (): void => setView({ kind: 'list' });
          if (guard === null) close();
          else guard(close);
          return;
        }
        case 'gudang':
        case 'claimList':
          setView({ kind: 'list' });
          return;
        case 'claims':
          setView(view.fromAll === true ? { kind: 'claimList' } : { kind: 'list' });
          return;
        case 'gudangPay':
        case 'gudangVoid':
          setView({ kind: 'gudang', gudang: view.gudang });
          return;
        case 'returnForm': {
          const guard = guardRef.current;
          if (guard === null) closeReturnForm();
          else guard(closeReturnForm);
          return;
        }
        case 'returnPick':
        case 'returnSupplier':
        case 'returnSupplierForm':
          setView({ kind: 'returnForm' });
          return;
        case 'returnSettle':
        case 'returnShipping':
        case 'returnVoidCredit':
        case 'returnUndo':
          setView({ kind: 'return', returnId: view.row.id });
          return;
        case 'billForm': {
          const guard = guardRef.current;
          if (guard === null) closeBillForm();
          else guard(closeBillForm);
          return;
        }
        case 'billPick':
        case 'billSupplier':
        case 'billSupplierForm':
          setView({ kind: 'billForm' });
          return;
        case 'billVoid':
        case 'billPay':
        case 'paymentVoid':
          setView({ kind: 'bill', billId: view.bill.id });
          return;
        case 'form': {
          // A half-written order asks first, through the form's discard sheet.
          const guard = guardRef.current;
          if (guard === null) closeForm();
          else guard(closeForm);
          return;
        }
        case 'pick':
        case 'formNota':
        case 'formSupplier':
        case 'formSupplierPick':
          setView({ kind: 'form' });
          return;
        case 'newPart': {
          // A half-filled new item asks first, through its form's discard sheet.
          const guard = guardRef.current;
          const back = () => setView({ kind: 'pick' });
          if (guard === null) back();
          else guard(back);
          return;
        }
        case 'receive':
        case 'receiptVoid':
          setView({ kind: 'order', orderId: view.order.id });
          return;
        case 'price':
          setView({ kind: 'order', orderId: view.orderId });
          return;
        case 'supplier':
          setView(
            view.supplier === undefined
              ? { kind: 'list' }
              : { kind: 'supplierPage', supplierId: view.supplier.id },
          );
          return;
        case 'consignment':
        case 'supplierRefund': {
          const guard = guardRef.current;
          const close = (): void => setView({ kind: 'supplierPage', supplierId: view.supplier.id });
          if (guard === null) close();
          else guard(close);
          return;
        }
      }
    };
    onRegisterPlaceStep?.({ back, listBeside: split });
    return () => onRegisterPlaceStep?.(null);
  }, [
    view,
    split,
    fromSupplier,
    fromOrder,
    closeForm,
    closeBillForm,
    closeReturnForm,
    onRegisterPlaceStep,
    filterStep.close,
  ]);

  const openOrder = (orderId: string, done: PurchasingKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'order', orderId, justPlaced: done === 'purchasing.done.placed' });
  };
  const write = (from: OrderDraft, orderId?: string): void => {
    setWriting({ orderId, from });
    setDraft(from);
    setView({ kind: 'form' });
  };
  // A form already being written stays: nothing typed is thrown away unasked.
  usePlaceOpen(showNewOrder, (filled) => {
    if (writing === null && billWriting === null && returnDraft === null) write(filled);
  });
  usePlaceOpen(showRestock, () => {
    if (writing === null && billWriting === null && returnDraft === null) {
      setView({ kind: 'restock' });
    }
  });
  const openBill = (billId: string, done: PurchasingKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'bill', billId });
  };
  const openGudang = (gudang: GudangChoice, done: PurchasingKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'gudang', gudang });
  };
  const openReturn = (returnId: string, done: PurchasingKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'return', returnId });
  };
  const writeBill = (writing: BillWriting): void => {
    setBillWriting(writing);
    setBillDraft(writing.from);
    setView({ kind: 'billForm' });
  };

  // The list's header carries the sync chip and the avatar; the pane beside it keeps neither.
  const paneChrome: ScreenChrome = split ? { syncChip: null, avatar: null } : chrome;
  const openId =
    view.kind === 'order'
      ? view.orderId
      : view.kind === 'bill'
        ? view.billId
        : view.kind === 'return'
          ? view.returnId
          : view.kind === 'claims'
            ? view.groupKey
            : view.kind === 'gudang'
              ? view.gudang.id
              : view.kind === 'supplierPage'
                ? view.supplierId
                : null;

  const list = (
    <OrderList
      chrome={chrome}
      onFilterStep={filterStep.onStep}
      narrowing={narrowing}
      filter={filter}
      onFilter={setFilter}
      billFilter={billFilter}
      onBillFilter={setBillFilter}
      place={place}
      // A form in the open record asks before another replaces it.
      onOpenOrder={(orderId) =>
        leaveStep(() => {
          setFromSupplier(null);
          if (orderId !== openId) openOrder(orderId);
        })
      }
      onNewOrder={() => leaveStep(() => write(EMPTY_ORDER))}
      onRestock={() => leaveStep(() => setView({ kind: 'restock' }))}
      onOpenBill={(billId) =>
        leaveStep(() => {
          setFromSupplier(null);
          if (billId === openId) return;
          setFromOrder(null);
          openBill(billId);
        })
      }
      onNewBill={() => leaveStep(() => writeBill({ from: EMPTY_BILL }))}
      onOpenGudang={(gudang) =>
        leaveStep(() => {
          if (gudang.id !== openId) openGudang(gudang);
        })
      }
      onOpenSupplier={(supplierId) =>
        leaveStep(() => {
          setFromSupplier(null);
          if (supplierId !== openId) setView({ kind: 'supplierPage', supplierId });
        })
      }
      onAddSupplier={() => leaveStep(() => setView({ kind: 'supplier' }))}
      onOpenReturn={(returnId) =>
        leaveStep(() => {
          setFromSupplier(null);
          if (returnId !== openId) openReturn(returnId);
        })
      }
      onNewReturn={() =>
        leaveStep(() => {
          setReturnDraft(EMPTY_RETURN);
          setView({ kind: 'returnForm' });
        })
      }
      onOpenClaims={(groupKey) =>
        leaveStep(() => {
          setFromSupplier(null);
          if (groupKey !== openId) setView({ kind: 'claims', groupKey });
        })
      }
      onOpenAllClaims={() =>
        leaveStep(() => {
          setFromSupplier(null);
          setView({ kind: 'claimList' });
        })
      }
      selectedId={split ? openId : null}
    />
  );

  // An order, bill or return opened from a supplier's page goes back there, and a bill opened from
  // its order back to that order.
  const leaveRecord = (): void => {
    if (view.kind === 'bill' && fromOrder?.billId === view.billId) {
      setNotice(null);
      return setView({ kind: 'order', orderId: fromOrder.orderId });
    }
    setView(
      fromSupplier === null ? { kind: 'list' } : { kind: 'supplierPage', supplierId: fromSupplier },
    );
  };
  const detail =
    view.kind === 'order' ? (
      <OrderDetail
        key={view.orderId}
        orderId={view.orderId}
        justPlaced={view.justPlaced === true}
        chrome={paneChrome}
        hideBack={split}
        onBack={leaveRecord}
        onEdit={(order) => write(draftOf(order), order.id)}
        onReceive={(order) => setView({ kind: 'receive', order })}
        onVoidReceipt={(order, receipt) => setView({ kind: 'receiptVoid', order, receipt })}
        onPrice={(line) => setView({ kind: 'price', orderId: view.orderId, line })}
        onNewBill={(order) =>
          void billDraftForOrder(runtime, order).then((from) =>
            writeBill({ orderId: order.id, from }),
          )
        }
        onOpenBill={(billId) => {
          setFromOrder({ billId, orderId: view.orderId });
          openBill(billId);
        }}
        onReturnOver={(order) => {
          void overReturnFor(inventory, order).then((draft) => {
            setReturnDraft(draft);
            setView({ kind: 'returnForm' });
          });
        }}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : view.kind === 'bill' ? (
      <BillDetail
        key={view.billId}
        billId={view.billId}
        chrome={paneChrome}
        hideBack={split}
        onBack={leaveRecord}
        onEdit={(bill) => writeBill({ billId: bill.id, from: billDraftOf(bill, Date.now()) })}
        onVoid={(bill) => setView({ kind: 'billVoid', bill })}
        onPay={(bill) => setView({ kind: 'billPay', bill })}
        onVoidPayment={(bill, payment) => setView({ kind: 'paymentVoid', bill, payment })}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : view.kind === 'gudang' ? (
      <GudangAccount
        key={view.gudang.id}
        gudang={view.gudang}
        chrome={paneChrome}
        hideBack={split}
        onBack={() => setView({ kind: 'list' })}
        onPay={(account) => setView({ kind: 'gudangPay', gudang: view.gudang, account })}
        onVoidPayment={(payment) => setView({ kind: 'gudangVoid', gudang: view.gudang, payment })}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : view.kind === 'return' ? (
      <ReturnDetail
        key={view.returnId}
        returnId={view.returnId}
        chrome={paneChrome}
        hideBack={split}
        onBack={leaveRecord}
        onSettle={(row) => setView({ kind: 'returnSettle', row })}
        onShipping={(row, shipping) => setView({ kind: 'returnShipping', row, shipping })}
        onVoidCredit={(row, credit) => setView({ kind: 'returnVoidCredit', row, credit })}
        onUndo={(row, undo) => setView({ kind: 'returnUndo', row, undo })}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : view.kind === 'claims' ? (
      <ClaimGroupScreen
        key={view.groupKey}
        chrome={paneChrome}
        hideBack={split}
        groupKey={view.groupKey}
        onBack={() => setView(view.fromAll === true ? { kind: 'claimList' } : { kind: 'list' })}
        onMakeReturn={(draft) => {
          setReturnDraft(draft);
          setView({ kind: 'returnForm' });
        }}
        openRecord={openRecord}
      />
    ) : view.kind === 'claimList' ? (
      <ClaimListScreen
        chrome={paneChrome}
        hideBack={split}
        onBack={() => setView({ kind: 'list' })}
        onOpen={(groupKey) => setView({ kind: 'claims', groupKey, fromAll: true })}
      />
    ) : view.kind === 'supplierPage' ? (
      <SupplierPage
        key={view.supplierId}
        chrome={paneChrome}
        hideBack={split}
        supplierId={view.supplierId}
        onBack={() => {
          setFromSupplier(null);
          setView({ kind: 'list' });
        }}
        onEdit={(supplier) => setView({ kind: 'supplier', supplier })}
        onNewOrder={(supplierId) => write({ ...EMPTY_ORDER, supplierId })}
        onOpenOrder={(orderId) => {
          setFromSupplier(view.supplierId);
          openOrder(orderId);
        }}
        onOpenBill={(billId) => {
          setFromSupplier(view.supplierId);
          setFromOrder(null);
          openBill(billId);
        }}
        onOpenReturn={(returnId) => {
          setFromSupplier(view.supplierId);
          openReturn(returnId);
        }}
        onRefund={(supplier, credit) => setView({ kind: 'supplierRefund', supplier, credit })}
        onConsignment={(supplier, task) => setView({ kind: 'consignment', supplier, task })}
      />
    ) : split ? (
      <EmptyState
        title={tp(
          filter === 'bills'
            ? 'purchasing.bill.pickOne'
            : filter === 'returns'
              ? 'purchasing.return.pickOne'
              : filter === 'suppliers'
                ? 'purchasing.supplier.pickOne'
                : 'purchasing.list.pickOrder',
        )}
        testID="purchasing.noOrderOpen"
      />
    ) : null;

  return (
    <ListDetail
      split={split}
      list={split || view.kind === 'list' ? list : null}
      detail={detail}
      testID="purchasing.split"
    >
      {beside ? null : fullScreen()}
    </ListDetail>
  );

  /** The tasks that keep the whole screen. */
  function fullScreen(): React.JSX.Element | null {
    switch (view.kind) {
      case 'list':
      case 'order':
      case 'bill':
      case 'return':
      case 'claims':
      case 'claimList':
      case 'gudang':
      case 'supplierPage':
        return null;
      case 'returnShipping':
        return (
          <ShippingStep
            chrome={chrome}
            row={view.row}
            shipping={view.shipping}
            onDone={() => openReturn(view.row.id, 'purchasing.shipping.saved')}
            onCancel={() => setView({ kind: 'return', returnId: view.row.id })}
          />
        );
      case 'returnForm':
        return (
          <ReturnForm
            chrome={chrome}
            draft={returnDraft ?? EMPTY_RETURN}
            onChange={setReturnDraft}
            onPickPart={() => setView({ kind: 'returnPick' })}
            onPickSupplier={() => setView({ kind: 'returnSupplier' })}
            onDone={(returnId) => {
              setReturnDraft(null);
              openReturn(returnId, 'purchasing.return.done.sent');
            }}
            onCancel={closeReturnForm}
            dirty={returnDraft !== null && returnChanged(returnDraft)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'returnPick':
        return (
          <PickPartStep
            chrome={chrome}
            owner="own"
            title={tp('purchasing.return.pickPart')}
            testID="purchasing.returnPick"
            withRusak
            picked={new Set((returnDraft ?? EMPTY_RETURN).lines.map((line) => line.itemId))}
            onPick={(item) => {
              setReturnDraft((now) => addReturnLine(now ?? EMPTY_RETURN, item));
              setView({ kind: 'returnForm' });
            }}
            onCancel={() => setView({ kind: 'returnForm' })}
          />
        );
      case 'returnSupplier':
        return (
          <SupplierPickStep
            chrome={chrome}
            value={returnDraft?.supplierId ?? null}
            onPick={(supplierId) => {
              setReturnDraft((now) => setReturnSupplier(now ?? EMPTY_RETURN, supplierId));
              setView({ kind: 'returnForm' });
            }}
            onAdd={() => setView({ kind: 'returnSupplierForm' })}
            onCancel={() => setView({ kind: 'returnForm' })}
          />
        );
      case 'returnSupplierForm':
        return (
          <SupplierForm
            chrome={chrome}
            onDone={(supplierId) => {
              setReturnDraft((now) => setReturnSupplier(now ?? EMPTY_RETURN, supplierId));
              setView({ kind: 'returnForm' });
            }}
            onCancel={() => setView({ kind: 'returnForm' })}
          />
        );
      case 'returnSettle':
        return (
          <SettleReturnStep
            chrome={chrome}
            row={view.row}
            onDone={() => openReturn(view.row.id, 'purchasing.return.done.settled')}
            onCancel={() => setView({ kind: 'return', returnId: view.row.id })}
          />
        );
      case 'returnUndo':
        return (
          <UndoReturnStep
            chrome={chrome}
            row={view.row}
            undo={view.undo}
            onDone={() =>
              openReturn(
                view.row.id,
                view.undo.kind === 'cancel'
                  ? 'purchasing.return.done.cancelled'
                  : 'purchasing.return.done.undone',
              )
            }
            onCancel={() => setView({ kind: 'return', returnId: view.row.id })}
          />
        );
      case 'returnVoidCredit':
        return (
          <VoidCreditStep
            chrome={chrome}
            row={view.row}
            credit={view.credit}
            onDone={() => openReturn(view.row.id, 'purchasing.return.done.creditVoided')}
            onCancel={() => setView({ kind: 'return', returnId: view.row.id })}
          />
        );
      case 'billForm':
        return (
          <BillForm
            chrome={chrome}
            billId={billWriting?.billId}
            draft={billDraft}
            onChange={setBillDraft}
            onPickPart={() => setView({ kind: 'billPick' })}
            onPickSupplier={() => setView({ kind: 'billSupplier' })}
            onDone={(billId) => {
              const edited = billWriting?.billId !== undefined;
              if (billWriting?.orderId !== undefined) {
                setFromOrder({ billId, orderId: billWriting.orderId });
              }
              setBillWriting(null);
              openBill(
                billId,
                edited ? 'purchasing.done.billSaved' : 'purchasing.done.billRecorded',
              );
            }}
            onCancel={closeBillForm}
            onOpenBill={(billId) => {
              setBillWriting(null);
              openBill(billId);
            }}
            dirty={billWriting !== null && billDraftChanged(billDraft, billWriting.from)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'billPick':
        return (
          <PickPartStep
            chrome={chrome}
            owner="own"
            title={tp('purchasing.pick.title')}
            testID="purchasing.pick"
            picked={new Set(billDraft.lines.map((line) => line.itemId))}
            onPick={(item) => {
              setBillDraft((now) => addBillLine(now, item));
              setView({ kind: 'billForm' });
            }}
            onCancel={() => setView({ kind: 'billForm' })}
          />
        );
      case 'billSupplier':
        return (
          <SupplierPickStep
            chrome={chrome}
            value={billDraft.supplierId}
            onPick={(supplierId) => {
              setBillDraft((now) => ({ ...now, supplierId }));
              setView({ kind: 'billForm' });
            }}
            onAdd={() => setView({ kind: 'billSupplierForm' })}
            onCancel={() => setView({ kind: 'billForm' })}
          />
        );
      case 'billSupplierForm':
        return (
          <SupplierForm
            chrome={chrome}
            onDone={(supplierId) => {
              setBillDraft((now) => ({ ...now, supplierId }));
              setView({ kind: 'billForm' });
            }}
            onCancel={() => setView({ kind: 'billForm' })}
          />
        );
      case 'billVoid':
        return (
          <VoidBillStep
            chrome={chrome}
            bill={view.bill}
            onDone={() => openBill(view.bill.id, 'purchasing.done.billVoided')}
            onCancel={() => setView({ kind: 'bill', billId: view.bill.id })}
          />
        );
      case 'billPay':
        return (
          <PayStep
            chrome={chrome}
            bill={view.bill}
            onDone={() => openBill(view.bill.id, 'purchasing.done.paid')}
            onCancel={() => setView({ kind: 'bill', billId: view.bill.id })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'paymentVoid':
        return (
          <VoidPaymentStep
            chrome={chrome}
            payee={view.bill.supplierName}
            bill={view.bill}
            payment={view.payment}
            onDone={() => openBill(view.bill.id, 'purchasing.done.paymentVoided')}
            onCancel={() => setView({ kind: 'bill', billId: view.bill.id })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'gudangPay':
        return (
          <GudangPayStep
            chrome={chrome}
            gudang={view.gudang}
            account={view.account}
            onDone={() => openGudang(view.gudang, 'purchasing.done.paid')}
            onCancel={() => setView({ kind: 'gudang', gudang: view.gudang })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'gudangVoid':
        return (
          <VoidGudangPaymentStep
            chrome={chrome}
            gudang={view.gudang}
            payment={view.payment}
            onDone={() => openGudang(view.gudang, 'purchasing.done.paymentVoided')}
            onCancel={() => setView({ kind: 'gudang', gudang: view.gudang })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'receiptVoid':
        return (
          <VoidReceiptStep
            chrome={chrome}
            order={view.order}
            receipt={view.receipt}
            onDone={() => openOrder(view.order.id, 'purchasing.done.receiptVoided')}
            onCancel={() => setView({ kind: 'order', orderId: view.order.id })}
          />
        );
      case 'receive':
        return (
          <ReceiveStep
            chrome={chrome}
            order={view.order}
            onDone={() => openOrder(view.order.id, 'purchasing.done.received')}
            onCancel={() => setView({ kind: 'order', orderId: view.order.id })}
          />
        );
      case 'price':
        return (
          <PriceStep
            chrome={chrome}
            line={view.line}
            onDone={() => openOrder(view.orderId, 'purchasing.done.priced')}
            onCancel={() => setView({ kind: 'order', orderId: view.orderId })}
          />
        );
      case 'form':
        return (
          <OrderForm
            chrome={chrome}
            orderId={writing?.orderId}
            draft={draft}
            onChange={setDraft}
            onPickPart={() => setView({ kind: 'pick' })}
            onAddSupplier={() => setView({ kind: 'formSupplier' })}
            onPickSupplier={() => setView({ kind: 'formSupplierPick' })}
            onFromNota={
              notaOffered && writing?.orderId === undefined
                ? () => setView({ kind: 'formNota' })
                : undefined
            }
            onDone={(orderId, placed) => {
              setWriting(null);
              if (placed && fromNota(draft)) {
                // Read from a nota, its goods are here: straight on to Terima barang, on its pages.
                void runtime.query('getOrder', { orderId }).then(
                  (page) => {
                    const order = page.rows[0];
                    if (order === undefined) openOrder(orderId, 'purchasing.done.placed');
                    else setView({ kind: 'receive', order });
                  },
                  () => openOrder(orderId, 'purchasing.done.placed'),
                );
                return;
              }
              openOrder(orderId, placed ? 'purchasing.done.placed' : 'purchasing.done.drafted');
            }}
            onCancel={closeForm}
            dirty={writing !== null && draftChanged(draft, writing.from)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'formNota':
        return (
          <NotaOrderStep
            chrome={chrome}
            supplierId={draft.supplierId}
            onDone={(nota) => {
              setDraft((now) => fillOrderFromNota(now, nota));
              setView({ kind: 'form' });
            }}
            onCancel={() => setView({ kind: 'form' })}
          />
        );
      case 'pick':
        return (
          <PickPartStep
            chrome={chrome}
            owner="own"
            title={tp('purchasing.pick.title')}
            testID="purchasing.pick"
            picked={new Set(draft.lines.map((line) => line.itemId))}
            onPick={(item) => {
              setDraft((now) => addLine(now, item));
              setView({ kind: 'form' });
            }}
            onAddNew={
              inventory.hasPermission(INVENTORY_PERMISSION.manageItems)
                ? (name) => setView({ kind: 'newPart', name })
                : undefined
            }
            onCancel={() => setView({ kind: 'form' })}
          />
        );
      case 'newPart':
        return (
          <PartForm
            chrome={chrome}
            name={view.name}
            onDone={(itemId, name) => {
              setDraft((now) => addLine(now, { id: itemId, name, pack: null }));
              setView({ kind: 'form' });
            }}
            onCancel={() => setView({ kind: 'pick' })}
            onRegisterDiscardGuard={registerGuard}
            testID="purchasing.newPart"
          />
        );
      case 'formSupplierPick':
        return (
          <SupplierPickStep
            chrome={chrome}
            value={draft.supplierId}
            onPick={(supplierId) => {
              setDraft((now) => ({ ...now, supplierId }));
              setView({ kind: 'form' });
            }}
            onAdd={() => setView({ kind: 'formSupplier' })}
            onCancel={() => setView({ kind: 'form' })}
          />
        );
      case 'formSupplier':
        return (
          <SupplierForm
            chrome={chrome}
            onDone={(supplierId) => {
              setDraft((now) => ({ ...now, supplierId }));
              setView({ kind: 'form' });
            }}
            onCancel={() => setView({ kind: 'form' })}
          />
        );
      case 'restock':
        return (
          <RestockStep
            chrome={chrome}
            onDone={(done) => {
              // The drafts wait among the running orders, to check and send.
              setFilter('open');
              setView({ kind: 'list' });
              toast?.({ message: done });
            }}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'supplier': {
        const edited = view.supplier;
        const leave = (): void =>
          setView(
            edited === undefined
              ? { kind: 'list' }
              : { kind: 'supplierPage', supplierId: edited.id },
          );
        return (
          <SupplierForm
            chrome={chrome}
            supplier={edited}
            onDone={(_supplierId, notice, archived) => {
              if (edited === undefined || archived) {
                setView({ kind: 'list' });
                toast?.({ message: notice });
              } else {
                toast?.({ message: notice });
                leave();
              }
            }}
            onCancel={leave}
          />
        );
      }
      case 'consignment': {
        const { supplier, task } = view;
        const back = (): void => setView({ kind: 'supplierPage', supplierId: supplier.id });
        const done = (message: PurchasingKey) => (): void => {
          toast?.({ message: tp(message) });
          back();
        };
        return task.kind === 'report' ? (
          <ConsignmentReportStep chrome={chrome} supplier={supplier} onCancel={back} />
        ) : task.kind === 'voidPayment' ? (
          <VoidPaymentStep
            chrome={chrome}
            payee={supplier.name}
            bill={null}
            payment={task.payment}
            onDone={done('purchasing.done.paymentVoided')}
            onCancel={back}
            onRegisterDiscardGuard={registerGuard}
          />
        ) : task.kind === 'pay' ? (
          <ConsignmentPayStep
            chrome={chrome}
            supplier={supplier}
            owed={task.owed}
            onDone={done('purchasing.consignment.paid')}
            onCancel={back}
            onRegisterDiscardGuard={registerGuard}
          />
        ) : (
          <ConsignmentVisitStep
            chrome={chrome}
            supplier={supplier}
            direction={task.direction}
            items={task.items}
            onDone={done(
              task.direction === 'in'
                ? 'purchasing.consignment.received'
                : 'purchasing.consignment.takenBack',
            )}
            onCancel={back}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      }
      case 'supplierRefund':
        return (
          <SupplierRefundStep
            chrome={chrome}
            supplier={view.supplier}
            credit={view.credit}
            onDone={() => {
              toast?.({ message: tp('purchasing.done.supplierRefunded') });
              setView({ kind: 'supplierPage', supplierId: view.supplier.id });
            }}
            onCancel={() => setView({ kind: 'supplierPage', supplierId: view.supplier.id })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
    }
  }
}
