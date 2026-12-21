// The customer's status page data (product-scope.md, "Customers follow their repair online"). No
// token: the link code printed on the slip is the credential, so this route sits outside bearer
// auth and is limited per IP instead.
//
//   GET /v1/public/status/:code   the servisan as the customer sees it (@bolusi/schemas
//                                 PublicRepairStatus), 404 for an unknown code, and 404 with
//                                 `details.reason: 'ended'` once the page has closed
//   POST /v1/public/status/:code/prices/:lineId   `{ answer: 'agree' | 'decline' }`: the customer
//                                 agrees to or declines a waiting price rise. The server records
//                                 it as the store would (signed by the business's system device,
//                                 judged by the change's own rule) and answers with the page as it
//                                 now stands; 409 CHANGE_REFUSED with `details.reason` 'decided'
//                                 (answered already, or the servisan moved on) or 'storeDecides'
//
// A code resolves through the one definer lookup for it (db-server findStatusLink), then every read
// runs in that tenant's own transaction, pinned to the servisan's store.
import { createServerProjectionEngine, type DB, type TenantDb } from '@bolusi/db-server';
import {
  customerPriceAnswer,
  normalizeStatusCode,
  readCustomerStatus,
  REPAIR_TICKET_ENTITY,
} from '@bolusi/modules/repair';
import { zPublicPriceAnswer, type PublicRepairStatus } from '@bolusi/schemas';
import type { Context } from 'hono';
import { Hono } from 'hono';

import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { statusExplanation } from '../ai/status-text.js';
import { ApiError } from '../errors.js';
import { enforceBucket } from '../middleware/rate-limit.js';
import { zJson } from '../middleware/validator-hook.js';
import { lockTenantCounter } from '../oplog/server-seq.js';
import { appendSystemOp } from '../oplog/system-op.js';
import { sendPriceAnswered } from '../push/fanout.js';
import { announceChange } from '../realtime/announce.js';
import { loadSystemIdentity } from '../sync/conflict-wiring.js';
import { systemRuleContext } from '../sync/system-writes.js';

/**
 * Lookups per IP per minute. Generous, because many customers share one carrier address; a code has
 * 60 bits, so guessing stays hopeless at this rate.
 */
export const PUBLIC_STATUS_IP_PER_MINUTE = 120;

/** Answers per IP per minute: a customer answers a change or two, never dozens. */
export const PUBLIC_PRICE_ANSWER_IP_PER_MINUTE = 20;

/** The page must never be cached by a proxy or indexed: the link is a credential. */
const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
} as const;

type Link = { readonly tenantId: string; readonly storeId: string; readonly ticketId: string };

/** The servisan a code names, or 404; both routes look it up the same way. */
async function findLink(deps: ServerDeps, c: Context<AppEnv>, bucket: string, perMinute: number) {
  enforceBucket(deps.perIpStore, `${bucket}:${deps.clientIp(c)}`, perMinute, deps.now());
  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) c.header(name, value);
  const code = normalizeStatusCode(c.req.param('code') ?? '');
  const link = code === null ? undefined : await deps.authDirectory.findStatusLink(code);
  if (link === undefined) throw new ApiError('NOT_FOUND');
  return link;
}

type Found = Extract<Awaited<ReturnType<typeof readCustomerStatus>>, { kind: 'found' }>;

async function readStatus(db: TenantDb, link: Link, now: number): Promise<Found> {
  const store = await db
    .selectFrom('stores')
    .select('name')
    .where('id', '=', link.storeId)
    .executeTakeFirst();
  const read = await readCustomerStatus(
    db as unknown as Parameters<typeof readCustomerStatus>[0],
    link,
    store?.name ?? '',
    now,
  );
  if (read.kind === 'missing') throw new ApiError('NOT_FOUND');
  if (read.kind === 'ended') throw new ApiError('NOT_FOUND', { reason: 'ended' });
  return read;
}

/**
 * The page with the technician's note in plain words, when there is one (ai/status-text.ts). It
 * is looked up outside the read's own transaction, so a model's wait never holds one open.
 */
async function explained(
  deps: ServerDeps,
  link: Link,
  read: Found,
  mayWrite: boolean,
): Promise<PublicRepairStatus> {
  const explanation = await statusExplanation(deps, link, read.note, mayWrite);
  return explanation === null ? read.status : { ...read.status, explanation };
}

export function createPublicStatusRouter(deps: ServerDeps) {
  return new Hono<AppEnv>()
    .get('/:code', async (c) => {
      const link = await findLink(deps, c, 'status', PUBLIC_STATUS_IP_PER_MINUTE);
      const read = await deps.forTenant(link.tenantId, (db) => readStatus(db, link, deps.now()));
      return c.json<PublicRepairStatus>(await explained(deps, link, read, true));
    })
    .post('/:code/prices/:lineId', zJson(zPublicPriceAnswer), async (c) => {
      const link = await findLink(deps, c, 'status-answer', PUBLIC_PRICE_ANSWER_IP_PER_MINUTE);
      const keyStore = deps.systemKeyStore;
      if (keyStore === undefined) throw new ApiError('INTERNAL');
      const { answer } = c.req.valid('json');
      const lineId = c.req.param('lineId');
      const { tenantId, storeId, ticketId } = link;
      const { status, tell } = await deps.tenantPushQueue(tenantId, () =>
        deps.forTenant(tenantId, async (db) => {
          // The push pipeline's lock order: the tenant counter, then the system chain.
          await lockTenantCounter(db, tenantId);
          // An ended page takes no answers: it refuses as it reads.
          await readStatus(db, link, deps.now());
          const write = await customerPriceAnswer(
            db as unknown as Parameters<typeof customerPriceAnswer>[0],
            link,
            lineId,
            answer,
          );
          if (write.kind === 'missing') throw new ApiError('NOT_FOUND');
          if (write.kind !== 'write') throw new ApiError('CHANGE_REFUSED', { reason: write.kind });
          const identity = await loadSystemIdentity(db, tenantId, keyStore);
          const { op } = await appendSystemOp(
            db,
            { crypto: deps.serverCrypto, now: deps.now, newId: deps.newOpLogId },
            {
              tenantId,
              ...identity,
              storeId,
              type: write.type,
              entityType: REPAIR_TICKET_ENTITY,
              entityId: ticketId,
              schemaVersion: write.schemaVersion,
              payload: write.payload,
              timestamp: deps.now(),
            },
          );
          // The change's own rule judges the customer's answer as it judges the store's; a refusal
          // takes the whole write back.
          try {
            await deps.opRegistry.checkRule(
              op,
              systemRuleContext(db, deps.serverCrypto, deps.now()),
            );
          } catch {
            throw new ApiError('CHANGE_REFUSED', { reason: 'decided' });
          }
          const engine = createServerProjectionEngine<DB>(db, tenantId, deps.projections, {
            batchWatermarks: true,
          });
          await engine.applyPulledOp(op);
          await engine.advancePulledWatermarks();
          return { status: await readStatus(db, link, deps.now()), tell: write.tell };
        }),
      );
      announceChange(deps, [{ tenantId, storeId }]);
      deps.deliveryDispatcher.dispatch(() =>
        sendPriceAnswered(deps.pushDelivery, { tenantId, storeId, ticketId, userIds: tell }),
      );
      // The kept explanation rides along; an answer never waits for a new one to be written.
      return c.json<PublicRepairStatus>(await explained(deps, link, status, false));
    });
}
