/**
 * "Per teknisi": each technician's work in hand on the board, busiest first, so an owner sees who
 * is behind: how many, how many late or waited on in the store, and the oldest. Each servisan opens.
 */
import { keepNumbersWhole, t } from '@bolusi/i18n';
import { Chip, EmptyState, ListRow, LoadingState, Sheet, Text, space } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { lateDays } from '../flows.js';
import { tn } from '../i18n.js';
import { technicianWorkFacts } from '../labels.js';
import type { TicketSummaryRow } from '../queries.js';
import { useTechnicianWork } from '../queue-hooks.js';
import { Section, repairStyles } from './parts.js';

export function TechnicianWorkSheet({
  now,
  onOpenTicket,
  onClose,
  testID = 'repair.team',
}: {
  readonly now: number;
  readonly onOpenTicket: (ticketId: string) => void;
  readonly onClose: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const work = useTechnicianWork(now, true);
  const data = work.status === 'ready' ? work.data : null;
  const row = (ticket: TicketSummaryRow): React.JSX.Element => {
    const late = data === null ? null : lateDays(ticket, data.lateLimit, now);
    const device = [ticket.deviceBrand, ticket.deviceModel].filter((s) => s !== '').join(' ');
    return (
      <ListRow
        key={ticket.id}
        primaryText={ticket.customerName}
        secondaryText={[ticket.ticketNumber, keepNumbersWhole(device)]
          .filter((s) => s !== '')
          .join(' · ')}
        secondaryAside={
          late === null ? (
            ticket.waiting ? (
              <Chip label={tn('repair.board.waiting')} icon="customer" tone="warning" />
            ) : undefined
          ) : (
            <Chip label={tn('repair.board.late', { days: late })} icon="clock" tone="danger" />
          )
        }
        onPress={() => {
          onClose();
          onOpenTicket(ticket.id);
        }}
        testID={`${testID}.ticket.${ticket.id}`}
      />
    );
  };
  return (
    <Sheet
      title={tn('repair.team.title')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID={testID}
    >
      {data === null ? (
        <LoadingState variant="spinner" testID={`${testID}.loading`} />
      ) : data.technicians.length === 0 ? (
        <EmptyState title={tn('repair.team.empty')} testID={`${testID}.empty`} />
      ) : (
        <View>
          {data.technicians.map((person, index) => (
            <Section
              key={person.id}
              title={person.name}
              first={index === 0}
              testID={`${testID}.person.${person.id}`}
            >
              <Text style={[repairStyles.muted, styles.facts]}>
                {technicianWorkFacts(person, now)}
              </Text>
              {person.tickets.map(row)}
            </Section>
          ))}
          {data.unassigned === 0 ? null : (
            <Section
              title={tn('repair.team.unassigned')}
              count={data.unassigned}
              testID={`${testID}.unassigned`}
            >
              <Text style={repairStyles.muted}>
                {tn('repair.assign.load', { count: data.unassigned })}
              </Text>
            </Section>
          )}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  facts: { marginBottom: space.xs },
});
