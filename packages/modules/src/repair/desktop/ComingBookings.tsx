// The bookings one customer still has to come for, on their page on the PC, as the phone lists them:
// when, with which phone and where it stands, each opening the booking on Janji.
import { Section } from '@bolusi/ui-web';

import { useRecordPress } from '../../screen-kit/record-links.js';
import { bookingFlag, bookingTime, useCustomerBookings } from '../bookings-view.js';
import { BOOKING_RECORD_KIND } from '../everywhere.js';
import { tn } from '../i18n.js';
import { BookingFlagChip } from './BookingsPage.js';

export function ComingBookings({
  records,
  now,
  testId,
}: {
  /** The customer's records, joined ones too: a booking knows them by number. */
  readonly records: readonly { readonly phone: string | null }[];
  readonly now: () => number;
  readonly testId: string;
}): React.JSX.Element | null {
  const bookings = useCustomerBookings(records, now);
  const press = useRecordPress();
  const rows = bookings.flatMap((row) => {
    const open = press({ kind: BOOKING_RECORD_KIND, id: row.id, at: row.at });
    return open === undefined ? [] : [{ row, open }];
  });
  if (rows.length === 0) return null;
  return (
    <Section title={tn('repair.booking.title')} testId={testId}>
      <ul className="divide-y divide-border">
        {rows.map(({ row, open }) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={open}
              className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-start gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
              data-testid={`${testId}.row.${row.id}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="break-words text-body text-text">
                  {bookingTime(row.at, now())}
                </span>
                <span className="break-words text-small text-text-muted">{row.device}</span>
                <span className="break-words text-small text-text-muted">{row.work}</span>
              </span>
              <BookingFlagChip flag={bookingFlag(row)} />
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
