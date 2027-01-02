// The customer's other servisan on the phone's servisan page: a warranty return or a regular is
// plain at a glance, and each row opens that servisan.
import { AmountRow, Rows, TextButton, space } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PAST_REPAIRS_SHOWN, pastRepairLine, type PastRepairLine } from '../customer-repairs.js';
import { tn } from '../i18n.js';
import type { QueryState } from '../../screen-kit/index.js';
import type { TicketSummaryRow } from '../queries.js';
import { useCustomerRepairs, usePhoneRepairs } from '../runtime.js';
import { Section } from './parts.js';

export function PastRepairs({
  customerId,
  ticketId,
  imei,
  onOpenTicket,
  title = tn('repair.pastRepairs.title'),
  owing,
  testID,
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
  readonly testID: string;
}): React.JSX.Element | null {
  return (
    <RepairList
      repairs={useCustomerRepairs(customerId, ticketId)}
      lineOf={(row) => pastRepairLine(row, { imei: imei ?? null })}
      onOpenTicket={onOpenTicket}
      title={title}
      owing={owing}
      testID={testID}
    />
  );
}

/** The servisan this very phone had under other customers. */
export function PhoneRepairs({
  ticket,
  onOpenTicket,
  testID,
}: {
  readonly ticket: Pick<TicketSummaryRow, 'id' | 'customerId' | 'deviceImei'>;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  return (
    <RepairList
      repairs={usePhoneRepairs(ticket)}
      lineOf={(row) => pastRepairLine(row, { byCustomer: true })}
      onOpenTicket={onOpenTicket}
      title={tn('repair.pastRepairs.phoneTitle')}
      testID={testID}
    />
  );
}

function RepairList({
  repairs,
  lineOf,
  onOpenTicket,
  title,
  owing,
  testID,
}: {
  readonly repairs: QueryState<readonly TicketSummaryRow[]>;
  readonly lineOf: (row: TicketSummaryRow) => PastRepairLine;
  readonly onOpenTicket: ((ticketId: string) => void) | undefined;
  readonly title: string;
  readonly owing?: ReadonlySet<string> | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  // Reference, not a task: nothing shows until there is something to show.
  if (repairs.status !== 'ready' || repairs.data.length === 0) return null;
  const rows = all ? repairs.data : repairs.data.slice(0, PAST_REPAIRS_SHOWN);
  return (
    <Section title={title} testID={testID}>
      <Rows>
        {rows.map((row) => {
          const line = lineOf(row);
          return (
            <AmountRow
              key={line.id}
              label={line.title}
              named
              detail={line.detail}
              detailWide
              flag={
                owing?.has(line.id) === true
                  ? { text: tn('repair.board.unpaid'), tone: 'warning' }
                  : null
              }
              value={line.amount}
              tone="muted"
              onPress={onOpenTicket === undefined ? undefined : () => onOpenTicket(line.id)}
              testID={`${testID}.row.${line.id}`}
            />
          );
        })}
      </Rows>
      {rows.length === repairs.data.length ? null : (
        <View style={styles.more}>
          <TextButton
            label={tn('repair.pastRepairs.showAll', { count: repairs.data.length })}
            onPress={() => setAll(true)}
            testID={`${testID}.showAll`}
          />
        </View>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  more: { marginTop: space.sm, alignItems: 'flex-start' },
});
