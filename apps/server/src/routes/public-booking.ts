// A store's booking page data (product-scope.md, "Bookings and the technician queue"). No token:
// the store gives the page's address to anyone, and the page only takes a request, so it shows the
// store and nothing of its bookings. The route sits outside bearer auth and is limited per IP, per
// page, per phone number and by how many requests wait unanswered (modules booking-request.ts).
//
//   GET  /v1/public/booking/:code   the page (@bolusi/schemas PublicBookingPage), 404 for an
//                                   unknown or turned-off code
//   POST /v1/public/booking/:code/requests   "Kirim permintaan" (PublicBookingRequest): recorded as
//                                   a `repair.booking_requested` the server signs for the customer;
//                                   answers `{ sent: true }` (the same answer when the same `key`
//                                   is sent again), or 409 CHANGE_REFUSED with `details.reason`
//                                   (BookingRequestRefusal)
import type { TenantDb } from '@bolusi/db-server';
import {
  bookingRecorded,
  bookingRequestWrite,
  normalizeBookingCode,
  readBookingPageHours,
  readBookingPageStore,
  REPAIR_BOOKING_ENTITY,
  REPAIR_OP,
  type BookingPageLink,
} from '@bolusi/modules/repair';
import { zPublicBookingRequest, type PublicBookingPage } from '@bolusi/schemas';
import type { Context } from 'hono';
import { Hono } from 'hono';

import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { enforceBucket, ipRateKey } from '../middleware/rate-limit.js';
import { zJson } from '../middleware/validator-hook.js';
import { storeClosedAt } from '../oplog/steps/scope.js';
import { sendBookingRequested } from '../push/fanout.js';
import { announceChange } from '../realtime/announce.js';
import { idOfRequest } from '../request-id.js';
import { writeAsServer } from '../sync/server-writes.js';

/** Page loads per IP per minute: many customers share one carrier address. */
export const PUBLIC_BOOKING_IP_PER_MINUTE = 60;

/** Requests per IP per minute, taken or not: a form corrected a few times, by a few people. */
export const PUBLIC_BOOKING_WRITE_IP_PER_MINUTE = 10;

/** Requests recorded per page per minute, from anywhere. */
export const PUBLIC_BOOKINGS_PER_LINK_PER_MINUTE = 10;

/**
 * Requests recorded per page from one IP per hour. A shop's Wi-Fi or a carrier address shared by
 * many still fits; one person filling a store's list with made-up customers does not.
 */
export const PUBLIC_BOOKINGS_PER_IP_PER_HOUR = 10;
const HOUR_MS = 3_600_000;

/** Its address is public, but a turned-off page must be gone at once. */
const PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
} as const;

type RepairDb = Parameters<typeof bookingRequestWrite>[0];

/** The store a code names, or 404. */
async function findPage(
  deps: ServerDeps,
  c: Context<AppEnv>,
  bucket: string,
  perMinute: number,
): Promise<BookingPageLink & { readonly code: string }> {
  enforceBucket(deps.perIpStore, `${bucket}:${ipRateKey(deps.clientIp(c))}`, perMinute, deps.now());
  for (const [name, value] of Object.entries(PAGE_HEADERS)) c.header(name, value);
  const code = normalizeBookingCode(c.req.param('code') ?? '');
  const link = code === null ? undefined : await deps.authDirectory.findBookingLink(code);
  if (link === undefined || code === null) throw new ApiError('NOT_FOUND');
  // A store that has closed takes nothing new.
  const closed = await deps.forTenant(link.tenantId, (db) => storeClosedAt(db, link.storeId));
  if (closed !== null) throw new ApiError('NOT_FOUND');
  return { ...link, code };
}

async function readPage(
  db: TenantDb,
  link: BookingPageLink,
  now: number,
): Promise<PublicBookingPage> {
  const row = await db
    .selectFrom('stores')
    .select('name')
    .where('id', '=', link.storeId)
    .executeTakeFirst();
  const store = await readBookingPageStore(db as unknown as RepairDb, link, row?.name ?? '');
  if (store === null) throw new ApiError('NOT_FOUND');
  return { store, now, hours: await readBookingPageHours(db as unknown as RepairDb, link, now) };
}

export function createPublicBookingRouter(deps: ServerDeps) {
  return new Hono<AppEnv>()
    .get('/:code', async (c) => {
      const link = await findPage(deps, c, 'booking', PUBLIC_BOOKING_IP_PER_MINUTE);
      const page = await deps.forTenant(link.tenantId, (db) => readPage(db, link, deps.now()));
      return c.json<PublicBookingPage>(page);
    })
    .post('/:code/requests', zJson(zPublicBookingRequest), async (c) => {
      const link = await findPage(deps, c, 'booking-write', PUBLIC_BOOKING_WRITE_IP_PER_MINUTE);
      const request = c.req.valid('json');
      const { tenantId, storeId } = link;
      const bookingId = idOfRequest(['booking', link.code], request.key);
      const recorded = await writeAsServer(deps, tenantId, async (db, record) => {
        const repairDb = db as unknown as RepairDb;
        if (await bookingRecorded(repairDb, link, bookingId)) return false;
        // It may have closed since the page was read; closing waits its turn like this write.
        if ((await storeClosedAt(db, storeId)) !== null) throw new ApiError('NOT_FOUND');
        const write = await bookingRequestWrite(repairDb, link, request, deps.now());
        if (write.kind === 'refused') {
          throw new ApiError('CHANGE_REFUSED', { reason: write.reason });
        }
        // Only requests that would be recorded count: a corrected form is never held back.
        enforceBucket(
          deps.perIpStore,
          `booking-link:${link.code}`,
          PUBLIC_BOOKINGS_PER_LINK_PER_MINUTE,
          deps.now(),
        );
        const { allowed } = deps.perIpStore.consume(
          `booking-hour:${link.code}:${ipRateKey(deps.clientIp(c))}`,
          PUBLIC_BOOKINGS_PER_IP_PER_HOUR,
          deps.now(),
          HOUR_MS,
        );
        if (!allowed) throw new ApiError('CHANGE_REFUSED', { reason: 'busy' });
        await record(
          {
            storeId,
            type: REPAIR_OP.bookingRequested,
            entityType: REPAIR_BOOKING_ENTITY,
            entityId: bookingId,
            schemaVersion: 1,
            payload: write.payload,
          },
          // The page was turned off between the lookup and the write.
          () => {
            throw new ApiError('NOT_FOUND');
          },
        );
        return true;
      });
      if (recorded) {
        announceChange(deps, [{ tenantId, storeId }]);
        deps.deliveryDispatcher.dispatch(() =>
          sendBookingRequested(deps.pushDelivery, { tenantId, storeId, bookingId }),
        );
      }
      return c.json({ sent: true as const });
    });
}
