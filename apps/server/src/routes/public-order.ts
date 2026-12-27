// A reseller's order page data (product-scope.md, "Penawaran and Pesanan"). No token: the code of
// the customer's order link is the credential, so this route sits outside bearer auth and is
// limited per IP, and orders per link.
//
//   GET  /v1/public/order/:code   the page (@bolusi/schemas PublicOrderPage), 404 for an unknown or
//                                 turned-off code
//   POST /v1/public/order/:code/orders   "Kirim pesanan" (PublicOrderRequest): recorded as a
//                                 `sales.quote_ordered` the server signs for the reseller; answers
//                                 `{ page, number }` (the same answer when the same `key` is sent
//                                 again), or 409 CHANGE_REFUSED with `details.reason`
//                                 (OrderRefusal) and `details.page`, the page as it now stands
//   POST /v1/public/order/:code/quotes/:quoteId/agree   "Setuju" on the store's penawaran: a
//                                 `sales.quote_agreed`; answers the page, or 409 CHANGE_REFUSED
//                                 with `details.reason` 'decided' once it no longer waits
//
// Each write is judged by its op's own rule as the system author and folded in the push
// transaction's lock order, as a pushed op; the store's sellers are told by push.
import type { TenantDb } from '@bolusi/db-server';
import {
  linkOrderNumber,
  linkOrderWrite,
  normalizeOrderCode,
  quoteOfLink,
  readOrderPage,
  SALES_OP,
  SALES_QUOTE_ENTITY,
  type OrderPageLink,
} from '@bolusi/modules/sales';
import { zPublicOrderRequest, type PublicOrderPage } from '@bolusi/schemas';
import type { Context } from 'hono';
import { Hono } from 'hono';

import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { enforceBucket, ipRateKey } from '../middleware/rate-limit.js';
import { zJson } from '../middleware/validator-hook.js';
import { storeClosedAt } from '../oplog/steps/scope.js';
import { sendLinkOrder } from '../push/fanout.js';
import { announceChange } from '../realtime/announce.js';
import { idOfRequest } from '../request-id.js';
import { loadSystemIdentity } from '../sync/conflict-wiring.js';
import { writeAsServer } from '../sync/server-writes.js';

/** Page loads per IP per minute: a reseller searching and reloading, many on one carrier address. */
export const PUBLIC_ORDER_IP_PER_MINUTE = 120;

/** Writes per IP per minute: an order or a "Setuju" now and then, never dozens. */
export const PUBLIC_ORDER_WRITE_IP_PER_MINUTE = 20;

/** Orders per link per minute: a konter sends one now and then; more is a stuck button or abuse. */
export const PUBLIC_ORDERS_PER_LINK_PER_MINUTE = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page must never be cached by a proxy or indexed: the link is a credential. */
const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
} as const;

/** The customer a code names, or 404. */
async function findLink(
  deps: ServerDeps,
  c: Context<AppEnv>,
  bucket: string,
  perMinute: number,
): Promise<OrderPageLink & { readonly code: string }> {
  enforceBucket(deps.perIpStore, `${bucket}:${ipRateKey(deps.clientIp(c))}`, perMinute, deps.now());
  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) c.header(name, value);
  const code = normalizeOrderCode(c.req.param('code') ?? '');
  const link = code === null ? undefined : await deps.authDirectory.findOrderLink(code);
  if (link === undefined || code === null) throw new ApiError('NOT_FOUND');
  // A store that has closed takes nothing new.
  const closed = await deps.forTenant(link.tenantId, (db) => storeClosedAt(db, link.storeId));
  if (closed !== null) throw new ApiError('NOT_FOUND');
  return { ...link, code };
}

async function readPage(db: TenantDb, link: OrderPageLink, now: number): Promise<PublicOrderPage> {
  const store = await db
    .selectFrom('stores')
    .select('name')
    .where('id', '=', link.storeId)
    .executeTakeFirst();
  const page = await readOrderPage(
    db as unknown as Parameters<typeof readOrderPage>[0],
    link,
    store?.name ?? '',
    now,
  );
  if (page === null) throw new ApiError('NOT_FOUND');
  return page;
}

/** A refusal the page shows, carrying the page as it now stands so it can redraw at once. */
class Refused extends Error {
  constructor(
    readonly reason: string,
    readonly page: PublicOrderPage,
  ) {
    super(reason);
  }
}

export function createPublicOrderRouter(deps: ServerDeps) {
  return new Hono<AppEnv>()
    .get('/:code', async (c) => {
      const link = await findLink(deps, c, 'order', PUBLIC_ORDER_IP_PER_MINUTE);
      const page = await deps.forTenant(link.tenantId, (db) => readPage(db, link, deps.now()));
      return c.json<PublicOrderPage>(page);
    })
    .post('/:code/orders', zJson(zPublicOrderRequest), async (c) => {
      const link = await findLink(deps, c, 'order-write', PUBLIC_ORDER_WRITE_IP_PER_MINUTE);
      const request = c.req.valid('json');
      const { tenantId, storeId } = link;
      const quoteId =
        request.key === undefined
          ? deps.newOpLogId()
          : idOfRequest(['order', link.code], request.key);
      try {
        const answer = await writeAsServer(deps, tenantId, async (db, record) => {
          // It may have closed since the page was read; closing waits its turn like this write.
          if ((await storeClosedAt(db, link.storeId)) !== null) throw new ApiError('NOT_FOUND');
          const keyStore = deps.systemKeyStore;
          if (keyStore === undefined) throw new ApiError('INTERNAL');
          const sent = await linkOrderNumber(
            db as unknown as Parameters<typeof linkOrderNumber>[0],
            link,
            quoteId,
          );
          if (sent !== null) {
            return { page: await readPage(db, link, deps.now()), number: sent, again: true };
          }
          const { systemDeviceId } = await loadSystemIdentity(db, tenantId, keyStore);
          const write = await linkOrderWrite(
            db as unknown as Parameters<typeof linkOrderWrite>[0],
            link,
            request,
            { now: deps.now(), deviceId: systemDeviceId },
          );
          if (write.kind === 'missing') throw new ApiError('NOT_FOUND');
          if (write.kind === 'refused') {
            throw new Refused(write.reason, await readPage(db, link, deps.now()));
          }
          // Only orders that would be recorded count: fixing a refused cart is never held back.
          enforceBucket(
            deps.perIpStore,
            `order-link:${link.code}`,
            PUBLIC_ORDERS_PER_LINK_PER_MINUTE,
            deps.now(),
          );
          await record(
            {
              storeId,
              entityType: SALES_QUOTE_ENTITY,
              schemaVersion: 1,
              type: SALES_OP.quoteOrdered,
              entityId: quoteId,
              payload: write.payload,
            },
            // The link was turned off, or a record moved, between the read and the write.
            async () => {
              throw new Refused('notOffered', await readPage(db, link, deps.now()));
            },
          );
          return {
            page: await readPage(db, link, deps.now()),
            number: write.payload.quoteNumber,
            again: false,
          };
        });
        const { again, ...body } = answer;
        if (!again) {
          announceChange(deps, [{ tenantId, storeId }]);
          deps.deliveryDispatcher.dispatch(() =>
            sendLinkOrder(deps.pushDelivery, { tenantId, storeId, quoteId, kind: 'ordered' }),
          );
        }
        return c.json(body);
      } catch (error) {
        if (error instanceof Refused) {
          throw new ApiError('CHANGE_REFUSED', { reason: error.reason, page: error.page });
        }
        throw error;
      }
    })
    .post('/:code/quotes/:quoteId/agree', async (c) => {
      const link = await findLink(deps, c, 'order-write', PUBLIC_ORDER_WRITE_IP_PER_MINUTE);
      const quoteId = c.req.param('quoteId');
      if (!UUID.test(quoteId)) throw new ApiError('NOT_FOUND');
      const { tenantId, storeId } = link;
      try {
        const page = await writeAsServer(deps, tenantId, async (db, record) => {
          // It may have closed since the page was read; closing waits its turn like this write.
          if ((await storeClosedAt(db, link.storeId)) !== null) throw new ApiError('NOT_FOUND');
          if (
            !(await quoteOfLink(db as unknown as Parameters<typeof quoteOfLink>[0], link, quoteId))
          ) {
            throw new ApiError('NOT_FOUND');
          }
          await record(
            {
              storeId,
              entityType: SALES_QUOTE_ENTITY,
              schemaVersion: 1,
              type: SALES_OP.quoteAgreed,
              entityId: quoteId,
              payload: {},
            },
            async () => {
              throw new Refused('decided', await readPage(db, link, deps.now()));
            },
          );
          return readPage(db, link, deps.now());
        });
        announceChange(deps, [{ tenantId, storeId }]);
        deps.deliveryDispatcher.dispatch(() =>
          sendLinkOrder(deps.pushDelivery, { tenantId, storeId, quoteId, kind: 'agreed' }),
        );
        return c.json<PublicOrderPage>(page);
      } catch (error) {
        if (error instanceof Refused) {
          throw new ApiError('CHANGE_REFUSED', { reason: error.reason, page: error.page });
        }
        throw error;
      }
    });
}
