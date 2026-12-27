/**
 * OpnameSurface — "Stock opname" on the phone: the store's opnames, one opened with its next step,
 * and every task reached from it (start one, count its parts, type a paper sheet in, review, approve,
 * send parts back, cancel), as local navigation like TransfersSurface: a section of the Barang
 * place. The paper sheet being typed in lives here, so it stays picked while parts are counted.
 * While anything is open it publishes a `PlaceStep`, so back closes the open step first.
 */
import { EmptyState, ListDetail, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  useDoneNote,
  usePlaceOpen,
  type DiscardGuard,
  type DocumentPrinter,
  type PlaceOpen,
  type PlaceStep,
  useToastScope,
} from '../../../screen-kit/index.js';
import type { PlaceHeader, ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import type { OpnameRow, OpnameSheetLine, OpnameSheetPrintRow } from '../../opname/queries.js';
import type { SheetFilter } from '../../opname/view.js';
import { useInventoryRuntime } from '../../runtime.js';
import { CountList } from './CountList.js';
import { CountStep } from './CountStep.js';
import { OpnameDetail } from './OpnameDetail.js';
import { OpnameList } from './OpnameList.js';
import { ReviewList } from './ReviewList.js';
import { SheetScanStep } from './SheetScanStep.js';
import {
  ApproveStep,
  PaperStep,
  PrintStep,
  RecountStep,
  RejectStep,
  StartStep,
} from './OpnameSteps.js';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'opname'; readonly opnameId: string }
  | { readonly kind: 'start' }
  | { readonly kind: 'count'; readonly opname: OpnameRow }
  | {
      readonly kind: 'part';
      readonly opname: OpnameRow;
      readonly line: OpnameSheetLine;
      /** The parts as the list showed them, so "next" follows the list. */
      readonly lines: readonly OpnameSheetLine[];
      readonly scanned: boolean;
      /** Each part's row number on the paper sheet being typed in; null while counting directly. */
      readonly numbers: ReadonlyMap<string, number> | null;
    }
  | { readonly kind: 'paper'; readonly opname: OpnameRow }
  | { readonly kind: 'scan'; readonly opname: OpnameRow; readonly typing: OpnameSheetPrintRow }
  | {
      readonly kind: 'print';
      readonly opname: OpnameRow;
      readonly lines: readonly OpnameSheetLine[];
    }
  | { readonly kind: 'review'; readonly opname: OpnameRow }
  | { readonly kind: 'recount'; readonly opname: OpnameRow; readonly itemIds: readonly string[] }
  | { readonly kind: 'approve'; readonly opname: OpnameRow }
  | { readonly kind: 'reject'; readonly opname: OpnameRow };

export interface OpnameSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  /** Prints a paper count sheet from this phone; null where it cannot print. */
  readonly printer: DocumentPrinter | null;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /**
   * Another place asks to show an opname from Perlu dicek: the open one waiting on its approver, or
   * the latest approved one whose stock changes did not all arrive. A part's stock history asks for
   * the one it names.
   */
  readonly show?: PlaceOpen<OpnameShow> | null | undefined;
}

export type OpnameShow = 'waiting' | 'unapplied' | { readonly opnameId: string };

/** The count a view is about, which its toasts stay with. */
function shownOpname(view: View): string | null {
  if (view.kind === 'opname') return view.opnameId;
  return view.kind === 'list' || view.kind === 'start' ? null : view.opname.id;
}

export function OpnameSurface({
  chrome,
  place,
  printer,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  show,
}: OpnameSurfaceProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [view, setView] = useState<View>({ kind: 'list' });
  useToastScope(shownOpname(view));
  const { note: notice, say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  // The paper sheet being typed in, for the opname it belongs to; null while counting directly.
  const [typing, setTyping] = useState<OpnameSheetPrintRow | null>(null);
  // The count list's search and filter outlive a trip to count one part.
  const [filter, setFilter] = useState<SheetFilter>('all');
  const [text, setText] = useState('');
  // Counting one part goes on to the next, until someone turns it off.
  const [goOn, setGoOn] = useState(true);
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  // On a wide screen the list stays beside the open opname; its tasks keep the whole screen.
  const beside = view.kind === 'list' || view.kind === 'opname';
  const split = useListDetailSplit() && beside;

  const openOpname = useCallback(
    (opnameId: string, done: InventoryKey | null = null): void => {
      setNotice(done);
      setView({ kind: 'opname', opnameId });
    },
    [setNotice],
  );

  usePlaceOpen(show, (which) => {
    const found =
      which === 'waiting'
        ? runtime.query('currentOpname', {}).then((page) => page.rows[0]?.id)
        : which === 'unapplied'
          ? runtime
              .query('listOpnames', {})
              .then((page) => page.rows.find((row) => row.unapplied > 0)?.id)
          : Promise.resolve(which.opnameId);
    void found.then((opnameId) => {
      const go = (): void =>
        opnameId === undefined ? setView({ kind: 'list' }) : openOpname(opnameId);
      const guard = guardRef.current;
      if (guard === null) go();
      else guard(go);
    });
  });

  useEffect(() => {
    if (view.kind === 'list') {
      onRegisterPlaceStep?.(null);
      return;
    }
    const back = (): void => {
      const leave = (go: () => void): void => {
        const guard = guardRef.current;
        if (guard === null) go();
        else guard(go);
      };
      switch (view.kind) {
        case 'opname':
          setView({ kind: 'list' });
          return;
        case 'start':
          leave(() => setView({ kind: 'list' }));
          return;
        case 'part':
          setView({ kind: 'count', opname: view.opname });
          return;
        case 'scan':
          leave(() => setView({ kind: 'count', opname: view.opname }));
          return;
        case 'recount':
          leave(() => setView({ kind: 'review', opname: view.opname }));
          return;
        case 'approve':
        case 'reject':
          leave(() => openOpname(view.opname.id));
          return;
        case 'count':
        case 'paper':
        case 'print':
        case 'review':
          openOpname(view.opname.id);
          return;
      }
    };
    onRegisterPlaceStep?.({ back, listBeside: split });
    return () => onRegisterPlaceStep?.(null);
  }, [view, split, openOpname, onRegisterPlaceStep]);

  const paneChrome: ScreenChrome = split ? { syncChip: null, avatar: null } : chrome;
  const openId = view.kind === 'opname' ? view.opnameId : null;
  const countingFrom = (opname: OpnameRow): void => {
    // A sheet picked for another opname is not this one's.
    if (typing !== null && typing.opnameId !== opname.id) setTyping(null);
    setView({ kind: 'count', opname });
  };

  const list = (
    <OpnameList
      chrome={chrome}
      place={place}
      onOpen={(opnameId) => {
        if (opnameId !== openId) openOpname(opnameId);
      }}
      onStart={() => setView({ kind: 'start' })}
      selectedId={split ? openId : null}
    />
  );

  const detail =
    view.kind === 'opname' ? (
      <OpnameDetail
        key={view.opnameId}
        opnameId={view.opnameId}
        chrome={paneChrome}
        hideBack={split}
        canPrint={printer !== null}
        onBack={() => setView({ kind: 'list' })}
        onCount={countingFrom}
        onRecounts={(opname) => {
          setTyping(null);
          setText('');
          setFilter('recount');
          setView({ kind: 'count', opname });
        }}
        onPrint={(opname, lines) => setView({ kind: 'print', opname, lines })}
        onTypePaper={(opname) => setView({ kind: 'paper', opname })}
        onReview={(opname) => setView({ kind: 'review', opname })}
        onApprove={(opname) => setView({ kind: 'approve', opname })}
        onReject={(opname) => setView({ kind: 'reject', opname })}
        notice={notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : split ? (
      <EmptyState title={ti('inventory.opname.list.pick')} testID="inventory.opname.noneOpen" />
    ) : null;

  return (
    <ListDetail
      split={split}
      list={split || view.kind === 'list' ? list : null}
      detail={detail}
      testID="inventory.opname.split"
    >
      {beside ? null : fullScreen()}
    </ListDetail>
  );

  function fullScreen(): React.JSX.Element | null {
    switch (view.kind) {
      case 'list':
      case 'opname':
        return null;
      case 'start':
        return (
          <StartStep
            chrome={chrome}
            onDone={(opnameId) => openOpname(opnameId, 'inventory.opname.done.started')}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'count':
        return (
          <CountList
            chrome={chrome}
            opname={view.opname}
            typing={typing?.opnameId === view.opname.id ? typing : null}
            filter={filter}
            onFilter={setFilter}
            text={text}
            onText={setText}
            onBack={() => openOpname(view.opname.id)}
            onCount={(line, lines, scanned, numbers) =>
              setView({ kind: 'part', opname: view.opname, line, lines, scanned, numbers })
            }
            onLive={() => setTyping(null)}
            onScan={
              typing?.opnameId === view.opname.id
                ? () => setView({ kind: 'scan', opname: view.opname, typing })
                : undefined
            }
          />
        );
      case 'scan':
        return (
          <SheetScanStep
            chrome={chrome}
            opname={view.opname}
            typing={view.typing}
            onDone={(saved) => {
              // What was not saved is still to count: the list shows those.
              if (saved.left > 0) setFilter('uncounted');
              setNotice('inventory.opname.scan.done');
              setView({ kind: 'count', opname: view.opname });
            }}
            onCancel={() => setView({ kind: 'count', opname: view.opname })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'part':
        return (
          <CountStep
            key={view.line.itemId}
            chrome={chrome}
            opname={view.opname}
            line={view.line}
            lines={view.lines}
            sheetId={typing?.opnameId === view.opname.id ? typing.sheetId : null}
            number={view.numbers?.get(view.line.itemId) ?? null}
            scanned={view.scanned}
            goOn={goOn}
            onGoOn={setGoOn}
            onNext={(line) => setView({ ...view, line })}
            onDone={() => setView({ kind: 'count', opname: view.opname })}
          />
        );
      case 'paper':
        return (
          <PaperStep
            chrome={chrome}
            opname={view.opname}
            typing={typing?.opnameId === view.opname.id ? typing : null}
            onPick={(sheet, opensOn) => {
              setTyping(sheet);
              setFilter(opensOn);
              setView({ kind: 'count', opname: view.opname });
            }}
            onCancel={() => openOpname(view.opname.id)}
          />
        );
      case 'print':
        return printer === null ? null : (
          <PrintStep
            chrome={chrome}
            opname={view.opname}
            lines={view.lines}
            printer={printer}
            onDone={() => openOpname(view.opname.id, 'inventory.opname.done.printed')}
            onCancel={() => openOpname(view.opname.id)}
          />
        );
      case 'review':
        return (
          <ReviewList
            chrome={chrome}
            opname={view.opname}
            onBack={() => openOpname(view.opname.id)}
            onRecount={(itemIds) => setView({ kind: 'recount', opname: view.opname, itemIds })}
          />
        );
      case 'recount':
        return (
          <RecountStep
            chrome={chrome}
            opnameId={view.opname.id}
            ended={view.opname.stage === 'submitted'}
            itemIds={view.itemIds}
            onDone={() => openOpname(view.opname.id, 'inventory.opname.done.recount')}
            onCancel={() => setView({ kind: 'review', opname: view.opname })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'approve':
        return (
          <ApproveStep
            chrome={chrome}
            opname={view.opname}
            onDone={(checked) =>
              openOpname(
                view.opname.id,
                checked
                  ? 'inventory.opname.done.approved'
                  : 'inventory.opname.done.approvedUnchecked',
              )
            }
            onCancel={() => openOpname(view.opname.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'reject':
        return (
          <RejectStep
            chrome={chrome}
            opnameId={view.opname.id}
            onDone={() => openOpname(view.opname.id, 'inventory.opname.done.rejected')}
            onCancel={() => openOpname(view.opname.id)}
            onRegisterDiscardGuard={registerGuard}
          />
        );
    }
  }
}
