/**
 * TransfersSurface — "Kiriman": parts sent between this store and the business's others, and
 * everything reached from them (a transfer, sending one, receiving one, settling one), as local
 * navigation like PurchasingSurface: a section of the Barang place. The send being written lives
 * here, so a trip to pick a part comes back to it. While anything is open it publishes a
 * `PlaceStep`, so back closes the open step first.
 */
import {
  useDoneNote,
  usePlaceOpen,
  useToastScope,
  type PlaceOpen,
} from '../../../screen-kit/index.js';
import { EmptyState, ListDetail, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { DiscardGuard, DocumentPrinter, PlaceStep } from '../../../screen-kit/index.js';
import { useListFilterStep, useListNarrowing } from '../../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import {
  EMPTY_SEND,
  addSendLine,
  sendChanged,
  sendStores,
  sentNotice,
  storeOptions,
  type SendDraft,
} from '../../transfers/form.js';
import type { TransferArrivalRow, TransferDetailRow } from '../../transfers/queries.js';
import { sendFromRequest } from '../../transfers/request-forms.js';
import type { StockRequestDetailRow } from '../../transfers/requests.js';
import { DeclineRequestStep } from './DeclineRequestStep.js';
import { RequestDetail } from './RequestDetail.js';
import { RequestList } from './RequestList.js';
import { PickStep } from '../../../screen-kit/screens/pick.js';
import { useStores } from '../../transfers/stores.js';
import { useShippingPriceAccess } from '../../transfers/shipping-price-forms.js';
import { MarkupsStep } from './MarkupsStep.js';
import { TrackingStep } from './TrackingStep.js';
import { PickPartStep } from '../PickPartStep.js';
import { DecideBrokenStep } from './DecideBrokenStep.js';
import { ReceiveTransferStep } from './ReceiveTransferStep.js';
import { SendForm } from './SendForm.js';
import { SettleStep } from './SettleStep.js';
import { TransferDetail } from './TransferDetail.js';
import { VoidArrivalStep } from './VoidArrivalStep.js';
import { TransferList } from './TransferList.js';
import type { KirimanView } from '../../transfers/form.js';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'transfer'; readonly transferId: string }
  | { readonly kind: 'request'; readonly requestId: string }
  | { readonly kind: 'decline'; readonly request: StockRequestDetailRow }
  | { readonly kind: 'ask' }
  | { readonly kind: 'askPick' }
  | { readonly kind: 'askPickStore' }
  | { readonly kind: 'send' }
  | { readonly kind: 'pick' }
  | { readonly kind: 'pickStore' }
  | { readonly kind: 'markups' }
  | { readonly kind: 'tracking'; readonly transfer: TransferDetailRow }
  | { readonly kind: 'receive'; readonly transfer: TransferDetailRow }
  | { readonly kind: 'decide'; readonly transfer: TransferDetailRow }
  | { readonly kind: 'settle'; readonly transfer: TransferDetailRow }
  | {
      readonly kind: 'voidArrival';
      readonly transfer: TransferDetailRow;
      readonly arrival: TransferArrivalRow;
    };

export interface TransfersSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  /** Null where this device cannot print. */
  readonly printer: DocumentPrinter | null;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Another place asks for one Kiriman (an item's stock history). */
  readonly showTransfer?: PlaceOpen<string> | null | undefined;
  /** Another place asks for one request of another store (Tanya AI). */
  readonly showRequest?: PlaceOpen<string> | null | undefined;
  /**
   * From a part's page: Minta barang opens filled with that store and part, or Kirim barang rusak
   * with what the part has in Rusak.
   */
  readonly askStock?: PlaceOpen<SendDraft> | null | undefined;
}

/** The transfer or request a view is about, which its toasts stay with. */
function shownTransfer(view: View): string | null {
  if (view.kind === 'transfer') return view.transferId;
  if (view.kind === 'request') return view.requestId;
  if (view.kind === 'decline') return view.request.id;
  return view.kind === 'receive' ||
    view.kind === 'decide' ||
    view.kind === 'settle' ||
    view.kind === 'voidArrival' ||
    view.kind === 'tracking'
    ? view.transfer.id
    : null;
}

export function TransfersSurface({
  chrome,
  place,
  printer,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  showTransfer,
  showRequest,
  askStock,
}: TransfersSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<View>({ kind: 'list' });
  // Asked for one Kiriman: a form being filled in stays open, as nothing typed is thrown away unasked.
  usePlaceOpen(showTransfer, (transferId) => {
    if (view.kind === 'list' || view.kind === 'transfer' || view.kind === 'request') {
      setView({ kind: 'transfer', transferId });
    }
  });
  const filterStep = useListFilterStep();
  const narrowing = useListNarrowing();
  const requestsNarrowing = useListNarrowing();
  useToastScope(shownTransfer(view));
  const [listView, setListView] = useState<KirimanView>('open');
  const { note: notice, say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  usePlaceOpen(showRequest, (requestId) => {
    if (view.kind === 'list' || view.kind === 'transfer' || view.kind === 'request') {
      setListView('requests');
      setView({ kind: 'request', requestId });
    }
  });
  const [draft, setDraft] = useState<SendDraft>(EMPTY_SEND);
  const [askDraft, setAskDraft] = useState<SendDraft>(EMPTY_SEND);
  // Asked from a part's page: a form being filled in stays, as nothing typed is thrown away unasked.
  usePlaceOpen(askStock, (ask) => {
    if (view.kind === 'list' || view.kind === 'transfer' || view.kind === 'request') {
      if (ask.place === 'rusak') {
        setDraft(ask);
        setView({ kind: 'send' });
        return;
      }
      setAskDraft(ask);
      setView({ kind: 'ask' });
    }
  });
  const stores = useStores();
  const shippingAccess = useShippingPriceAccess();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  // A send answering a request goes back to that request.
  const answering = draft.requestId;
  const closeSend = useCallback((): void => {
    setDraft(EMPTY_SEND);
    setView(answering === null ? { kind: 'list' } : { kind: 'request', requestId: answering });
  }, [answering]);
  const closeAsk = useCallback((): void => {
    setAskDraft(EMPTY_SEND);
    setView({ kind: 'list' });
  }, []);

  // On a wide screen the list stays beside the open transfer. Sending, receiving and settling are
  // tasks of their own and keep the whole screen.
  const beside = view.kind === 'list' || view.kind === 'transfer' || view.kind === 'request';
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
        case 'transfer':
        case 'request':
          setView({ kind: 'list' });
          return;
        case 'decline':
          setView({ kind: 'request', requestId: view.request.id });
          return;
        case 'ask': {
          const guard = guardRef.current;
          if (guard === null) closeAsk();
          else guard(closeAsk);
          return;
        }
        case 'askPick':
        case 'askPickStore':
          setView({ kind: 'ask' });
          return;
        case 'send': {
          const guard = guardRef.current;
          if (guard === null) closeSend();
          else guard(closeSend);
          return;
        }
        case 'pick':
        case 'pickStore':
          setView({ kind: 'send' });
          return;
        case 'markups': {
          const guard = guardRef.current;
          if (guard === null) setView({ kind: 'list' });
          else guard(() => setView({ kind: 'list' }));
          return;
        }
        case 'receive':
        case 'decide':
        case 'settle':
        case 'voidArrival':
          setView({ kind: 'transfer', transferId: view.transfer.id });
          return;
        case 'tracking': {
          const guard = guardRef.current;
          const leave = (): void => setView({ kind: 'transfer', transferId: view.transfer.id });
          if (guard === null) leave();
          else guard(leave);
          return;
        }
      }
    };
    onRegisterPlaceStep?.({ back, listBeside: split });
    return () => onRegisterPlaceStep?.(null);
  }, [view, split, closeSend, closeAsk, onRegisterPlaceStep, filterStep.close]);

  const openTransfer = (transferId: string, done: InventoryKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'transfer', transferId });
  };

  const openRequest = (requestId: string, done: InventoryKey | null = null): void => {
    setNotice(done);
    setView({ kind: 'request', requestId });
  };

  const paneChrome: ScreenChrome = split ? { syncChip: null, avatar: null } : chrome;
  const openId =
    view.kind === 'transfer' ? view.transferId : view.kind === 'request' ? view.requestId : null;

  const list =
    listView === 'requests' ? (
      <RequestList
        chrome={chrome}
        place={place}
        narrowing={requestsNarrowing}
        onView={setListView}
        onOpen={(requestId) => {
          if (requestId !== openId) openRequest(requestId);
        }}
        onAsk={() => {
          setAskDraft(EMPTY_SEND);
          setView({ kind: 'ask' });
        }}
        selectedId={split ? openId : null}
      />
    ) : (
      <TransferList
        chrome={chrome}
        onFilterStep={filterStep.onStep}
        narrowing={narrowing}
        filter={listView}
        onFilter={setListView}
        place={place}
        onOpen={(transferId) => {
          if (transferId !== openId) openTransfer(transferId);
        }}
        onSend={() => {
          setDraft(EMPTY_SEND);
          setView({ kind: 'send' });
        }}
        onMarkups={shippingAccess.sets ? () => setView({ kind: 'markups' }) : undefined}
        selectedId={split ? openId : null}
      />
    );

  const detail =
    view.kind === 'request' ? (
      <RequestDetail
        key={view.requestId}
        requestId={view.requestId}
        chrome={paneChrome}
        hideBack={split}
        onBack={() => setView({ kind: 'list' })}
        onSend={(request) => {
          setDraft(sendFromRequest(request));
          setView({ kind: 'send' });
        }}
        onDecline={(request) => setView({ kind: 'decline', request })}
        onOpenTransfer={(transferId) => openTransfer(transferId)}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : view.kind === 'transfer' ? (
      <TransferDetail
        key={view.transferId}
        transferId={view.transferId}
        chrome={paneChrome}
        hideBack={split}
        onBack={() => setView({ kind: 'list' })}
        onReceive={(transfer) => setView({ kind: 'receive', transfer })}
        onDecide={(transfer) => setView({ kind: 'decide', transfer })}
        onSettle={(transfer) => setView({ kind: 'settle', transfer })}
        onVoidArrival={(transfer, arrival) => setView({ kind: 'voidArrival', transfer, arrival })}
        onTrack={(transfer) => setView({ kind: 'tracking', transfer })}
        printer={printer}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : split ? (
      <EmptyState
        title={ti(
          listView === 'requests' ? 'inventory.request.pick' : 'inventory.transfer.list.pick',
        )}
        testID="inventory.transfers.noneOpen"
      />
    ) : null;

  return (
    <ListDetail
      split={split}
      list={split || view.kind === 'list' ? list : null}
      detail={detail}
      testID="inventory.transfers.split"
    >
      {beside ? null : fullScreen()}
    </ListDetail>
  );

  function fullScreen(): React.JSX.Element | null {
    switch (view.kind) {
      case 'list':
      case 'transfer':
      case 'request':
        return null;
      case 'ask':
        return (
          <SendForm
            mode="ask"
            chrome={chrome}
            draft={askDraft}
            onChange={setAskDraft}
            onPickPart={() => setView({ kind: 'askPick' })}
            onPickStore={() => setView({ kind: 'askPickStore' })}
            onDone={(requestId) => {
              setAskDraft(EMPTY_SEND);
              setListView('requests');
              openRequest(requestId, 'inventory.request.done.asked');
            }}
            onCancel={closeAsk}
            dirty={sendChanged(askDraft)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'askPick':
        return (
          <PickPartStep
            chrome={chrome}
            title={ti('inventory.pick.title')}
            picked={new Set(askDraft.lines.map((line) => line.itemId))}
            onPick={(item) => {
              setAskDraft((now) => addSendLine(now, item));
              setView({ kind: 'ask' });
            }}
            onCancel={() => setView({ kind: 'ask' })}
            testID="inventory.ask.pick"
          />
        );
      case 'askPickStore':
        return (
          <PickStep
            chrome={chrome}
            title={ti('inventory.request.form.store')}
            options={storeOptions(stores)}
            value={askDraft.toStoreId}
            onPick={(toStoreId) => {
              setAskDraft((now) => ({ ...now, toStoreId }));
              setView({ kind: 'ask' });
            }}
            onCancel={() => setView({ kind: 'ask' })}
            searchHint={ti('inventory.transfer.form.storeSearchHint')}
            testID="inventory.ask.storePick"
          />
        );
      case 'decline':
        return (
          <DeclineRequestStep
            chrome={chrome}
            request={view.request}
            onDone={() => openRequest(view.request.id, 'inventory.request.done.declined')}
            onCancel={() => setView({ kind: 'request', requestId: view.request.id })}
          />
        );
      case 'send':
        return (
          <SendForm
            chrome={chrome}
            draft={draft}
            onChange={setDraft}
            onPickPart={() => setView({ kind: 'pick' })}
            onPickStore={() => setView({ kind: 'pickStore' })}
            onDone={(transferId) => {
              setDraft(EMPTY_SEND);
              openTransfer(transferId, sentNotice(draft));
            }}
            onCancel={closeSend}
            dirty={sendChanged(draft)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'tracking':
        return (
          <TrackingStep
            chrome={chrome}
            transfer={view.transfer}
            onDone={() => openTransfer(view.transfer.id, 'inventory.tracking.saved')}
            onCancel={() => setView({ kind: 'transfer', transferId: view.transfer.id })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'markups':
        return (
          <MarkupsStep
            chrome={chrome}
            onDone={() => {
              setNotice('inventory.markup.saved');
              setView({ kind: 'list' });
            }}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'pick':
        return (
          <PickPartStep
            chrome={chrome}
            title={ti('inventory.pick.title')}
            picked={new Set(draft.lines.map((line) => line.itemId))}
            onPick={(item) => {
              setDraft((now) => addSendLine(now, item));
              setView({ kind: 'send' });
            }}
            onCancel={() => setView({ kind: 'send' })}
            from={draft.place}
            testID="inventory.send.pick"
          />
        );
      case 'pickStore':
        return (
          <PickStep
            chrome={chrome}
            title={ti('inventory.transfer.form.store')}
            options={storeOptions(sendStores(draft, stores))}
            value={draft.toStoreId}
            onPick={(toStoreId) => {
              setDraft((now) => ({ ...now, toStoreId }));
              setView({ kind: 'send' });
            }}
            onCancel={() => setView({ kind: 'send' })}
            searchHint={ti('inventory.transfer.form.storeSearchHint')}
            testID="inventory.send.storePick"
          />
        );
      case 'receive':
        return (
          <ReceiveTransferStep
            chrome={chrome}
            transfer={view.transfer}
            onDone={(said) => openTransfer(view.transfer.id, said)}
            onCancel={() => setView({ kind: 'transfer', transferId: view.transfer.id })}
          />
        );
      case 'voidArrival':
        return (
          <VoidArrivalStep
            chrome={chrome}
            transfer={view.transfer}
            arrival={view.arrival}
            onDone={() => openTransfer(view.transfer.id, 'inventory.transfer.done.arrivalVoided')}
            onCancel={() => setView({ kind: 'transfer', transferId: view.transfer.id })}
          />
        );
      case 'decide':
        return (
          <DecideBrokenStep
            chrome={chrome}
            transfer={view.transfer}
            onDone={(said) => openTransfer(view.transfer.id, said)}
            onCancel={() => setView({ kind: 'transfer', transferId: view.transfer.id })}
          />
        );
      case 'settle':
        return (
          <SettleStep
            chrome={chrome}
            transfer={view.transfer}
            onDone={() => openTransfer(view.transfer.id, 'inventory.transfer.done.settled')}
            onCancel={() => setView({ kind: 'transfer', transferId: view.transfer.id })}
          />
        );
    }
  }
}
