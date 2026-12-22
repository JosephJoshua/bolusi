// "Link janji", shared by the phone and the PC: the store's booking page, shared with customers as a
// link or a QR code by anyone who takes phones in, and turned on, replaced or turned off by who runs
// the store's reminders. Each app only draws it.
import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';
import { bookingLink } from './booking-link.js';
import { REPAIR_PERMISSION } from './constants.js';
import { tn } from './i18n.js';
import { useRepairQuery, useRepairRuntime, useStoreDisplayName } from './runtime.js';

/** The address as people read it aloud or copy it by hand: what a browser needs no more than. */
export function bookingLinkShown(url: string): string {
  return url.replace(/^https?:\/\//, '');
}

export interface BookingLinkForm {
  /** Null while it is still being read. */
  readonly state: 'off' | 'on' | null;
  /** Turn it on, replace it, turn it off. */
  readonly canManage: boolean;
  /** The page as a customer opens it; null while off, or where this app knows no web address. */
  readonly url: string | null;
  /** What is shared with a customer: the link with a line saying what it is for. */
  readonly message: string | null;
  /** A new address: the store's first, or one in place of the old, which then stops working. */
  readonly make: (onDone?: () => void) => void;
  readonly turnOff: (onDone?: () => void) => void;
  readonly runner: ActionRunner;
}

export function useBookingLinkForm(): BookingLinkForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const storeName = useStoreDisplayName();
  const query = useRepairQuery(
    async (rt) => (await rt.query('bookingLink', {})).rows[0]?.code ?? null,
    'bookingLink',
  );
  const code = query.status === 'ready' ? query.data : null;
  const site = runtime.statusSite;
  const url = code === null || site === null ? null : bookingLink(site, code);
  const set = (on: boolean, onDone?: () => void): void => {
    void runner
      .run(() => runtime.run('setBookingLink', { on }))
      .then((result) => {
        if (result === undefined) return;
        say(
          tn(
            !on
              ? 'repair.booking.link.turnedOff'
              : code === null
                ? 'repair.booking.link.made'
                : 'repair.booking.link.replaced',
          ),
        );
        onDone?.();
      });
  };
  return {
    state: query.status !== 'ready' ? null : code === null ? 'off' : 'on',
    canManage: runtime.hasPermission(REPAIR_PERMISSION.setUncollectedDays),
    url,
    message:
      url === null ? null : tn('repair.booking.link.message', { store: storeName ?? '', url }),
    make: (onDone) => set(true, onDone),
    turnOff: (onDone) => set(false, onDone),
    runner,
  };
}
