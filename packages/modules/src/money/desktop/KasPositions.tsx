// Posisi kas on the counter PC: every drawer with the cash in it now, and every QRIS, EDC and bank
// account with what came in and went out over the period chosen (positions.tsx). Two tables that
// share their columns, so the figures line up down the page.
import { formatMoney } from '@bolusi/i18n';
import { Section, Segmented, StatePanel } from '@bolusi/ui-web';
import { Wallet } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';

import { tm } from '../i18n.js';
import { PERIOD_LABEL, POSITION_PERIODS, useMoneyPositions } from '../positions.js';
import type { MoneyPositionRow } from '../queries.js';

const GRID =
  'grid w-full grid-cols-[minmax(200px,2fr)_repeat(3,minmax(120px,1fr))] items-center gap-x-4 px-4';

export function KasPositions({ now }: { readonly now: () => number }): React.JSX.Element {
  const testId = 'money.desk.positions';
  const [nonce, setNonce] = useState(0);
  const { period, setPeriod, query } = useMoneyPositions(now, nonce);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6" data-testid={testId}>
      <div className="flex max-w-5xl flex-col gap-6">
        {/* The period moves only the in and out columns: a drawer's cash is always now. */}
        <div className="flex items-center gap-3">
          <span className="text-small text-text-muted">{tm('money.positions.period')}</span>
          <Segmented
            label={tm('money.positions.period')}
            options={POSITION_PERIODS.map((value) => ({ value, label: tm(PERIOD_LABEL[value]) }))}
            value={period}
            onChange={setPeriod}
            testId={`${testId}.period`}
          />
        </div>
        <QueryPanel query={query} onRetry={() => setNonce((n) => n + 1)}>
          {(rows) => {
            const drawers = rows.filter((row) => row.kind === 'drawer');
            const accounts = rows.filter((row) => row.kind !== 'drawer');
            if (rows.length === 0) {
              return (
                <StatePanel
                  icon={Wallet}
                  title={tm('money.positions.none')}
                  testId={`${testId}.empty`}
                />
              );
            }
            return (
              <>
                {drawers.length === 0 ? null : (
                  <Section title={tm('money.positions.drawers')} testId={`${testId}.drawers`}>
                    <Table rows={drawers} withBalance testId={`${testId}.drawer`} />
                  </Section>
                )}
                {accounts.length === 0 ? null : (
                  <Section title={tm('money.positions.accounts')} testId={`${testId}.accounts`}>
                    <p className="text-small text-text-muted">
                      {tm('money.positions.accountsHint')}
                    </p>
                    <Table rows={accounts} withBalance={false} testId={`${testId}.account`} />
                  </Section>
                )}
              </>
            );
          }}
        </QueryPanel>
      </div>
    </div>
  );
}

function Table({
  rows,
  withBalance,
  testId,
}: {
  readonly rows: readonly MoneyPositionRow[];
  /** Drawers show their cash now; an account has no balance Bolusi could know. */
  readonly withBalance: boolean;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="rounded-md border border-border bg-surface">
      <div
        aria-hidden
        className={`${GRID} border-b border-border py-2 text-small font-semibold text-text-muted`}
      >
        <span>{tm('money.methods.name')}</span>
        <span className="text-right">{withBalance ? tm('money.positions.now') : ''}</span>
        <span className="text-right">{tm('money.positions.inHeader')}</span>
        <span className="text-right">{tm('money.positions.outHeader')}</span>
      </div>
      <ul>
        {rows.map((row) => (
          <li
            key={row.ref}
            className={`${GRID} border-b border-border py-3 last:border-b-0`}
            data-testid={`${testId}.${row.ref}`}
          >
            <span className="min-w-0 break-words text-body font-semibold text-text">
              {row.name ?? tm('money.drawer.main')}
            </span>
            <span className="tabular text-right text-body font-semibold text-text">
              {row.balance === null ? '' : formatMoney(row.balance)}
            </span>
            <span className="tabular text-right text-body text-text">{formatMoney(row.in)}</span>
            <span className="tabular text-right text-body text-text">{formatMoney(row.out)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
