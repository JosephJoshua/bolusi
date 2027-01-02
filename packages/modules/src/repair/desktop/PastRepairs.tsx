// The customer's other servisan on the PC's servisan pane, as the phone lists them: a warranty
// return or a regular is plain at a glance, and each row opens that servisan.
import { formatMoney } from '@bolusi/i18n';
import { Button, Section } from '@bolusi/ui-web';
import { useState } from 'react';

import { PAST_REPAIRS_SHOWN, pastRepairLine, type PastRepairLine } from '../customer-repairs.js';
import { tn } from '../i18n.js';
import type { QueryState } from '../../screen-kit/index.js';
import type { TicketSummaryRow } from '../queries.js';
import { useCustomerRepairs, usePhoneRepairs } from '../runtime.js';

export function PastRepairs({
  customerId,
  ticketId,
  imei,
  onOpenTicket,
  title = tn('repair.pastRepairs.title'),
  owing,
  testId,
}: {
  readonly customerId: string;
  /** This servisan, left out of the list; '' lists them all (the customer's page). */
  readonly ticketId: string;
  /** The phone in hand: other servisan of that very phone say so. */
  readonly imei?: string | null | undefined;
  readonly title?: string | undefined;
  /** The servisan still owed on, which say so; any other amount is only what was charged. */
  readonly owing?: ReadonlySet<string> | undefined;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element | null {
  return (
    <RepairList
      repairs={useCustomerRepairs(customerId, ticketId)}
      lineOf={(row) => pastRepairLine(row, { imei: imei ?? null })}
      onOpenTicket={onOpenTicket}
      title={title}
      owing={owing}
      testId={testId}
    />
  );
}

/** The servisan this very phone had under other customers. */
export function PhoneRepairs({
  ticket,
  onOpenTicket,
  testId,
}: {
  readonly ticket: Pick<TicketSummaryRow, 'id' | 'customerId' | 'deviceImei'>;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element | null {
  return (
    <RepairList
      repairs={usePhoneRepairs(ticket)}
      lineOf={(row) => pastRepairLine(row, { byCustomer: true })}
      onOpenTicket={onOpenTicket}
      title={tn('repair.pastRepairs.phoneTitle')}
      testId={testId}
    />
  );
}

function RepairList({
  repairs,
  lineOf,
  onOpenTicket,
  title,
  owing,
  testId,
}: {
  readonly repairs: QueryState<readonly TicketSummaryRow[]>;
  readonly lineOf: (row: TicketSummaryRow) => PastRepairLine;
  readonly onOpenTicket: ((ticketId: string) => void) | undefined;
  readonly title: string;
  readonly owing?: ReadonlySet<string> | undefined;
  readonly testId: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  // Reference, not a task: nothing shows until there is something to show.
  if (repairs.status !== 'ready' || repairs.data.length === 0) return null;
  const rows = all ? repairs.data : repairs.data.slice(0, PAST_REPAIRS_SHOWN);
  return (
    <Section title={title} testId={testId}>
      <ul className="divide-y divide-border">
        {rows.map((row) => {
          const line = lineOf(row);
          const body = (
            <>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="break-words text-body text-text">{line.title}</span>
                <span className="whitespace-pre-line break-words text-small text-text-muted">
                  {line.detail}
                </span>
                {owing?.has(line.id) === true ? (
                  <span className="text-small font-semibold text-warning">
                    {tn('repair.board.unpaid')}
                  </span>
                ) : null}
              </span>
              <span className="tabular whitespace-nowrap text-body text-text-muted">
                {formatMoney(line.amount)}
              </span>
            </>
          );
          return (
            <li key={line.id} data-testid={`${testId}.row.${line.id}`}>
              {onOpenTicket === undefined ? (
                <div className="flex items-start gap-4 py-2">{body}</div>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenTicket(line.id)}
                  className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-start gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                  data-testid={`${testId}.open.${line.id}`}
                >
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length === repairs.data.length ? null : (
        <Button
          label={tn('repair.pastRepairs.showAll', { count: repairs.data.length })}
          variant="text"
          size="sm"
          className="-ml-2 self-start"
          onClick={() => setAll(true)}
          data-testid={`${testId}.showAll`}
        />
      )}
    </Section>
  );
}
