// Uang saat ini on the counter PC: every drawer with the cash in it now, then every drawer and QRIS,
// EDC and bank account with what came in and went out over the period chosen beside that table's
// title (positions.tsx). The two never share a row, so no figure seems to add up to another.
import { formatMoney } from '@bolusi/i18n';
import { Section, Segmented, StatePanel } from '@bolusi/ui-web';
import { Wallet } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';

import { KasBooks } from './Books.js';

import { tm } from '../i18n.js';
import {
  PERIOD_LABEL,
  POSITION_PERIODS,
  depositsLabel,
  positionLines,
  useMoneyPositions,
  type BankNow,
  type DrawerNow,
} from '../positions.js';

const ROW = 'grid w-full items-center gap-x-4 px-4';
const NOW_GRID = `${ROW} grid-cols-[minmax(200px,1fr)_minmax(140px,auto)]`;
const FLOW_GRID = `${ROW} grid-cols-[minmax(200px,1fr)_repeat(2,minmax(140px,auto))]`;

export function KasPositions({
  now,
  books = false,
  beforeBolusi,
  beforeBolusiFirst = false,
}: {
  readonly now: () => number;
  /** The owners' equipment and loans under where the money sits: what else they have and owe. */
  readonly books?: boolean | undefined;
  /** What the store owed and was owed before Bolusi, last: a section of its own. */
  readonly beforeBolusi?: ReactNode;
  /** That section comes first, for someone who came here to fill it in ("Siapkan toko"). */
  readonly beforeBolusiFirst?: boolean | undefined;
}): React.JSX.Element {
  const testId = 'money.desk.positions';
  const [nonce, setNonce] = useState(0);
  const { period, setPeriod, query } = useMoneyPositions(now, nonce);

  return (
    <div className="min-h-0 flex-1 scroll-pane-6 py-6" data-testid={testId}>
      <div className="flex max-w-5xl flex-col gap-6">
        {beforeBolusiFirst && beforeBolusi !== undefined ? (
          <>
            {beforeBolusi}
            <hr className="border-border" />
          </>
        ) : null}
        <QueryPanel query={query} onRetry={() => setNonce((n) => n + 1)}>
          {({ rows, banks, deposits, uses }) => {
            if (rows.length === 0) {
              return (
                <StatePanel
                  icon={Wallet}
                  title={tm('money.positions.none')}
                  testId={`${testId}.empty`}
                />
              );
            }
            const { drawers, flows } = positionLines(rows);
            return (
              <>
                {drawers.length === 0 ? null : (
                  <Section title={tm('money.positions.drawers')} testId={`${testId}.drawers`}>
                    <Places places={drawers} testId={`${testId}.drawer`} />
                  </Section>
                )}
                {banks.length === 0 ? null : (
                  <Section
                    title={tm('money.positions.banks')}
                    note={tm('money.positions.banksHint')}
                    testId={`${testId}.banks`}
                  >
                    <Places places={banks} testId={`${testId}.bank`} />
                  </Section>
                )}
                {/* Customers' money inside the drawers and accounts: not the store's to spend. */}
                {deposits === null ? null : (
                  <Section
                    title={tm('money.positions.deposits')}
                    note={tm('money.positions.depositsHint')}
                    testId={`${testId}.deposits`}
                  >
                    <div className="rounded-md border border-border bg-surface">
                      <div className={`${NOW_GRID} py-3`}>
                        <span className="min-w-0 break-words text-body text-text">
                          {depositsLabel(deposits)}
                        </span>
                        <span
                          className="tabular text-right text-body text-text"
                          data-testid={`${testId}.deposits.total`}
                        >
                          {formatMoney(deposits.total)}
                        </span>
                      </div>
                    </div>
                  </Section>
                )}
                <Section
                  title={tm('money.positions.period')}
                  note={
                    flows.length > drawers.length && banks.length === 0
                      ? tm('money.positions.accountsHint')
                      : null
                  }
                  action={
                    <Segmented
                      label={tm('money.positions.period')}
                      size="sm"
                      options={POSITION_PERIODS.map((value) => ({
                        value,
                        label: tm(PERIOD_LABEL[value]),
                      }))}
                      value={period}
                      onChange={setPeriod}
                      testId={`${testId}.period`}
                    />
                  }
                  testId={`${testId}.flows`}
                >
                  <div className="rounded-md border border-border bg-surface">
                    <div
                      aria-hidden
                      className={`${FLOW_GRID} border-b border-border py-2 text-small font-semibold text-text-muted`}
                    >
                      <span>{tm('money.positions.place')}</span>
                      <span className="text-right">{tm('money.positions.inHeader')}</span>
                      <span className="text-right">{tm('money.positions.outHeader')}</span>
                    </div>
                    <ul>
                      {flows.map((flow) => (
                        <li
                          key={flow.ref}
                          className={`${FLOW_GRID} border-b border-border py-3 last:border-b-0`}
                          data-testid={`${testId}.flow.${flow.ref}`}
                        >
                          <span className="min-w-0 break-words text-body text-text">
                            {flow.name}
                          </span>
                          {/* Under labelled columns the figure needs no sign. */}
                          <Cell amount={flow.inAmount} />
                          <Cell amount={flow.outAmount} />
                        </li>
                      ))}
                    </ul>
                  </div>
                </Section>
                {/* Over the same period: each time a customer's money paid for something. */}
                {uses.length === 0 ? null : (
                  <Section title={tm('money.positions.depositUses')} testId={`${testId}.uses`}>
                    <ul className="rounded-md border border-border bg-surface">
                      {uses.map((use) => (
                        <li
                          key={use.id}
                          className={`${NOW_GRID} border-b border-border py-3 last:border-b-0`}
                          data-testid={`${testId}.use.${use.id}`}
                        >
                          <span className="flex min-w-0 flex-col">
                            <span className="break-words text-body text-text">{use.title}</span>
                            <span className="break-words text-small text-text-muted">
                              {use.detail}
                            </span>
                          </span>
                          <span className="tabular text-right text-body text-text">
                            {formatMoney(use.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
              </>
            );
          }}
        </QueryPanel>
        {/* Apart from the money: what the owners have and owe, for Neraca. */}
        {books ? (
          <section className="flex flex-col gap-6 border-t border-border pt-6">
            <header className="flex flex-col gap-1">
              <h2 className="text-title font-bold text-text">{tm('money.book.title')}</h2>
              <p className="text-body text-text-muted">{tm('money.book.summary')}</p>
            </header>
            <KasBooks now={now} />
          </section>
        ) : null}
        {beforeBolusiFirst ? null : beforeBolusi}
      </div>
    </div>
  );
}

/** Drawers, or bank accounts with the methods paid into them, and what each holds. */
function Places({
  places,
  testId,
}: {
  readonly places: readonly (DrawerNow | BankNow)[];
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul className="rounded-md border border-border bg-surface">
      {places.map((place) => (
        <li
          key={place.ref}
          className={`${NOW_GRID} border-b border-border py-3 last:border-b-0`}
          data-testid={`${testId}.${place.ref}`}
        >
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-body font-semibold text-text">{place.name}</span>
            {!('includes' in place) || place.includes === null ? null : (
              <span className="break-words text-small text-text-muted">
                {tm('money.statement.includes', { names: place.includes })}
              </span>
            )}
            {!('note' in place) || place.note === null ? null : (
              <span className="text-small text-text-muted">{place.note}</span>
            )}
          </span>
          {place.balance === null ? (
            <span className="text-right text-body text-text-muted">
              {tm('money.positions.unknown')}
            </span>
          ) : (
            <span className="tabular text-right text-body font-semibold text-text">
              {formatMoney(place.balance)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A Masuk or Keluar figure; nothing moved is a quiet dash, never a column of "Rp 0". */
function Cell({ amount }: { readonly amount: number }): React.JSX.Element {
  return amount === 0 ? (
    <span className="text-right text-body text-text-muted" aria-label={formatMoney(0)}>
      —
    </span>
  ) : (
    <span className="tabular text-right text-body text-text">{formatMoney(amount)}</span>
  );
}
