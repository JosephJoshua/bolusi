/**
 * PaySurface — "Gaji", a section of the Tim place: the store's people and everything reached from
 * them (a person's pay, giving a kasbon, an installment back, paying the month, salary and rate,
 * the store's commission, commission by hand, cancelling a mistake), as local navigation like
 * PurchasingSurface. While anything is open it publishes a `PlaceStep`, so back closes it first.
 */
import { formatMoney } from '@bolusi/i18n';
import { ListDetail, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  useDoneNote,
  type DiscardGuard,
  type PlaceStep,
  useToastScope,
} from '../../screen-kit/index.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';

import type { BpjsTerms } from '../bpjs.js';
import { nextPayMonth, usePersonName, type PayUndo, type StoreRates } from '../forms.js';
import { tpay } from '../i18n.js';
import type { BpjsSettingRow, KasbonStatement, PayStatement } from '../queries.js';
import type { TaxOpeningAsk } from '../pph21.js';
import { monthText, nameWhole } from '../statement-view.js';
import type { ThrDue, ThrTerms } from '../thr.js';

import { PayList } from './PayList.js';
import { NoPersonOpen, PersonPay } from './PayScreens.js';
import {
  AdjustStep,
  KasbonCutStep,
  TaxOpeningStep,
  BonusStep,
  KasbonStep,
  PayMonthStep,
  PayThrStep,
  RepayStep,
  StoreCommissionStep,
  BpjsStep,
  TermsStep,
  ThrTermsStep,
  UndoStep,
} from './PaySteps.js';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'person'; readonly userId: string }
  | { readonly kind: 'kasbon'; readonly userId: string | null }
  | { readonly kind: 'repay'; readonly userId: string; readonly balance: number }
  | {
      readonly kind: 'payout';
      readonly userId: string;
      readonly statement: PayStatement;
      readonly at: number;
    }
  | { readonly kind: 'terms'; readonly userId: string; readonly statement: PayStatement }
  | {
      readonly kind: 'storeCommission';
      readonly current: StoreRates;
      readonly bpjs: BpjsSettingRow | null;
    }
  | { readonly kind: 'bpjs'; readonly current: BpjsSettingRow }
  | { readonly kind: 'adjust'; readonly userId: string; readonly owed: number }
  | { readonly kind: 'cut'; readonly userId: string; readonly kasbon: KasbonStatement }
  | {
      readonly kind: 'taxOpening';
      readonly userId: string;
      readonly ask: TaxOpeningAsk;
      readonly bpjs: BpjsTerms | null;
    }
  | {
      readonly kind: 'thrTerms';
      readonly userId: string;
      readonly terms: ThrTerms | null;
      /** Asked from the list, so it goes back there. */ readonly fromList?: true;
    }
  | {
      readonly kind: 'thr';
      readonly userId: string;
      readonly due: ThrDue;
      readonly statement: PayStatement;
    }
  | { readonly kind: 'bonus'; readonly userId: string; readonly statement: PayStatement }
  | { readonly kind: 'undo'; readonly userId: string; readonly undo: PayUndo };

export interface PaySurfaceProps {
  /** Someone to show open, reached from another screen; back from them returns there (`onReturn`). */
  readonly openUserId?: string | undefined;
  readonly onReturn?: (() => void) | undefined;
  /** Whose pay shows now, for a screen that opens a record out of it and returns; null on the list. */
  readonly onPerson?: ((userId: string | null) => void) | undefined;
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

/** The person a view is about, which its toasts stay with. */
function shownPerson(view: View): string | null {
  return view.kind === 'list' || view.kind === 'storeCommission' || view.kind === 'bpjs'
    ? null
    : view.userId;
}

export function PaySurface({
  openUserId,
  onReturn,
  onPerson,
  chrome,
  place,
  now,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
}: PaySurfaceProps): React.JSX.Element {
  const [view, setView] = useState<View>(
    openUserId === undefined ? { kind: 'list' } : { kind: 'person', userId: openUserId },
  );
  const person = shownPerson(view);
  useToastScope(person);
  useEffect(() => onPerson?.(person), [onPerson, person]);
  // Done steps are said in a toast; the note is only kept where no toast is shown.
  const { note: notice, say: setNotice } = useDoneNote();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  const beside = view.kind === 'list' || view.kind === 'person';
  const split = useListDetailSplit() && beside;

  // Kept from the first render: the opener clears its ask once the screen is up.
  const [reached] = useState(openUserId);
  /** Back from a person: the list, or whatever screen opened them. */
  const leavePerson = useCallback(
    (userId: string): void => {
      if (onReturn !== undefined && userId === reached) onReturn();
      else setView({ kind: 'list' });
    },
    [onReturn, reached],
  );

  /** Where a step goes back to: the person it was for, else the list. */
  const home = useCallback((userId: string | null): View => {
    return userId === null ? { kind: 'list' } : { kind: 'person', userId };
  }, []);
  const stepUser = (v: View): string | null =>
    v.kind === 'list' ||
    v.kind === 'storeCommission' ||
    v.kind === 'bpjs' ||
    v.kind === 'person' ||
    (v.kind === 'thrTerms' && v.fromList === true)
      ? null
      : v.userId;

  useEffect(() => {
    if (view.kind === 'list') {
      onRegisterPlaceStep?.(null);
      return;
    }
    const back = (): void => {
      if (view.kind === 'person') {
        leavePerson(view.userId);
        return;
      }
      if (view.kind === 'storeCommission' || view.kind === 'bpjs') {
        setView({ kind: 'list' });
        return;
      }
      const to = home(stepUser(view));
      const guard = guardRef.current;
      if (guard === null) setView(to);
      else guard(() => setView(to));
    };
    onRegisterPlaceStep?.({ back, listBeside: split });
    return () => onRegisterPlaceStep?.(null);
  }, [view, split, home, leavePerson, onRegisterPlaceStep]);

  const done = (to: View, message: string): void => {
    setNotice(message);
    setView(to);
  };
  const name = usePersonName();
  const paneChrome: ScreenChrome = split ? { syncChip: null, avatar: null } : chrome;
  const openId = view.kind === 'person' ? view.userId : null;

  const list = (
    <PayList
      chrome={chrome}
      place={place}
      now={now}
      onOpenPerson={(userId) => {
        if (userId === openId) return;
        setNotice(null);
        setView({ kind: 'person', userId });
      }}
      onGiveKasbon={() => setView({ kind: 'kasbon', userId: null })}
      onSetCommission={(current, bpjs) => setView({ kind: 'storeCommission', current, bpjs })}
      onSetBpjs={(current) => setView({ kind: 'bpjs', current })}
      onSetThr={(row) =>
        setView({ kind: 'thrTerms', userId: row.person.id, terms: null, fromList: true })
      }
      notice={view.kind === 'list' || split ? notice : null}
      onClearNotice={() => setNotice(null)}
      selectedId={split ? openId : null}
    />
  );

  const detail =
    view.kind === 'person' ? (
      <PersonPay
        key={view.userId}
        chrome={paneChrome}
        userId={view.userId}
        now={now}
        hideBack={split}
        onBack={() => leavePerson(view.userId)}
        onPay={(statement, at) => setView({ kind: 'payout', userId: view.userId, statement, at })}
        onKasbon={() => setView({ kind: 'kasbon', userId: view.userId })}
        onRepay={(balance) => setView({ kind: 'repay', userId: view.userId, balance })}
        onTerms={(statement) => setView({ kind: 'terms', userId: view.userId, statement })}
        onAdjust={(statement) =>
          setView({ kind: 'adjust', userId: view.userId, owed: statement.commission.owed })
        }
        onTaxOpening={(ask, bpjs) =>
          setView({ kind: 'taxOpening', userId: view.userId, ask, bpjs })
        }
        onKasbonCut={(kasbon) => setView({ kind: 'cut', userId: view.userId, kasbon })}
        onThrTerms={(terms) => setView({ kind: 'thrTerms', userId: view.userId, terms })}
        onThr={(due, statement) => setView({ kind: 'thr', userId: view.userId, due, statement })}
        onBonus={(statement) => setView({ kind: 'bonus', userId: view.userId, statement })}
        onUndo={(undo) => setView({ kind: 'undo', userId: view.userId, undo })}
        notice={split ? null : notice}
        onClearNotice={() => setNotice(null)}
      />
    ) : split ? (
      <NoPersonOpen />
    ) : null;

  return (
    <ListDetail
      split={split}
      list={split || view.kind === 'list' ? list : null}
      detail={detail}
      testID="pay.split"
    >
      {beside ? null : fullScreen()}
    </ListDetail>
  );

  function fullScreen(): React.JSX.Element | null {
    const cancel = (): void => setView(home(stepUser(view)));
    switch (view.kind) {
      case 'list':
      case 'person':
        return null;
      case 'kasbon':
        return (
          <KasbonStep
            chrome={chrome}
            userId={view.userId}
            onDone={(outcome, given) =>
              done(
                home(view.userId),
                tpay(outcome === 'asked' ? 'pay.kasbon.askedFor' : 'pay.kasbon.doneFor', {
                  amount: formatMoney(given.amount),
                  name: nameWhole(name(given.userId)),
                }),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'repay':
        return (
          <RepayStep
            chrome={chrome}
            userId={view.userId}
            balance={view.balance}
            onDone={() =>
              done(
                home(view.userId),
                tpay('pay.repay.doneFor', {
                  name: nameWhole(name(view.userId)),
                }),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'payout':
        return (
          <PayMonthStep
            key={view.statement.month}
            onPayInstead={(statement) => setView({ ...view, statement })}
            chrome={chrome}
            statement={view.statement}
            name={name(view.userId)}
            at={view.at}
            onDone={() =>
              done(
                home(view.userId),
                tpay('pay.payout.doneFor', {
                  month: monthText(view.statement.month),
                  name: nameWhole(name(view.userId)),
                }),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'terms':
        return (
          <TermsStep
            chrome={chrome}
            userId={view.userId}
            name={name(view.userId)}
            terms={view.statement.terms}
            storePercent={view.statement.storePercent}
            bpjs={{ on: view.statement.bpjsOn, terms: view.statement.bpjsTerms }}
            tax={{ on: view.statement.taxOn, ptkp: view.statement.ptkp }}
            onDone={() =>
              done(home(view.userId), tpay('pay.terms.done', { name: name(view.userId) }))
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'storeCommission':
        return (
          <StoreCommissionStep
            chrome={chrome}
            current={view.current}
            onSetBpjs={
              view.bpjs === null ? undefined : () => setView({ kind: 'bpjs', current: view.bpjs! })
            }
            onDone={() => done({ kind: 'list' }, tpay('pay.storeCommission.done'))}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'bpjs':
        return (
          <BpjsStep
            chrome={chrome}
            current={view.current}
            onDone={() => done({ kind: 'list' }, tpay('pay.bpjs.done'))}
            onCancel={() => setView({ kind: 'list' })}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'adjust':
        return (
          <AdjustStep
            chrome={chrome}
            userId={view.userId}
            name={name(view.userId)}
            owed={view.owed}
            onDone={() => done(home(view.userId), tpay('pay.adjust.done'))}
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'taxOpening':
        return (
          <TaxOpeningStep
            chrome={chrome}
            userId={view.userId}
            name={name(view.userId)}
            ask={view.ask}
            bpjs={view.bpjs}
            onDone={() => done(home(view.userId), tpay('pay.taxOpening.done'))}
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'cut':
        return (
          <KasbonCutStep
            chrome={chrome}
            userId={view.userId}
            name={name(view.userId)}
            kasbon={view.kasbon}
            onDone={() => done(home(view.userId), tpay('pay.kasbon.cutDone'))}
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'thrTerms':
        return (
          <ThrTermsStep
            chrome={chrome}
            userId={view.userId}
            name={name(view.userId)}
            terms={view.terms}
            now={now()}
            onDone={() =>
              done(
                home(stepUser(view)),
                tpay('pay.thr.done', { name: nameWhole(name(view.userId)) }),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'thr':
        return (
          <PayThrStep
            chrome={chrome}
            statement={view.statement}
            name={name(view.userId)}
            due={view.due}
            onDone={() =>
              done(
                home(view.userId),
                tpay('pay.thr.doneFor', { name: nameWhole(name(view.userId)) }),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'bonus':
        return (
          <BonusStep
            chrome={chrome}
            statement={view.statement}
            name={name(view.userId)}
            onDone={(when) =>
              done(
                home(view.userId),
                tpay(when === 'now' ? 'pay.bonus.doneNow' : 'pay.bonus.doneLater', {
                  name: nameWhole(name(view.userId)),
                  month: monthText(nextPayMonth(view.statement)),
                }),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
      case 'undo':
        return (
          <UndoStep
            chrome={chrome}
            undo={view.undo}
            name={name(view.userId)}
            onDone={() =>
              done(
                home(view.userId),
                tpay(view.undo.kind === 'writeOff' ? 'pay.undo.writtenOff' : 'pay.undo.done'),
              )
            }
            onCancel={cancel}
            onRegisterDiscardGuard={registerGuard}
          />
        );
    }
  }
}
