// The bookings one customer still has to come for, on their page on the phone: when, with which phone
// and where it stands, each opening the booking on Janji.
import { Rows } from '@bolusi/ui';

import { useRecordPress } from '../../screen-kit/record-links.js';
import { RecordRow } from '../../screen-kit/screens/record-row.js';
import { bookingFlag, bookingTime, useCustomerBookings } from '../bookings-view.js';
import { BOOKING_RECORD_KIND } from '../everywhere.js';
import { tn } from '../i18n.js';
import { Section } from './parts.js';

export function ComingBookings({
  records,
  now,
  testID,
}: {
  /** The customer's records, joined ones too: a booking knows them by number. */
  readonly records: readonly { readonly phone: string | null }[];
  readonly now: () => number;
  readonly testID: string;
}): React.JSX.Element | null {
  const bookings = useCustomerBookings(records, now);
  const press = useRecordPress();
  const rows = bookings.flatMap((row) => {
    const open = press({ kind: BOOKING_RECORD_KIND, id: row.id, at: row.at });
    return open === undefined ? [] : [{ row, open, flag: bookingFlag(row) }];
  });
  if (rows.length === 0) return null;
  return (
    <Section title={tn('repair.booking.title')} testID={testID}>
      <Rows>
        {rows.map(({ row, open, flag }) => (
          <RecordRow
            key={row.id}
            title={bookingTime(row.at, now())}
            chip={flag === null ? null : { ...flag, label: flag.text }}
            details={row.device}
            meta={row.work}
            selected={false}
            onPress={open}
            testID={`${testID}.row.${row.id}`}
          />
        ))}
      </Rows>
    </Section>
  );
}
