// What the server says of a store's WhatsApp, to the person the call proves:
//
//   GET /v1/whatsapp/automatic?storeId=   the store's number, and this month's messages and cost, for
//                                         whoever sets its automatic messages (whatsapp/automatic.ts)
//   GET /v1/whatsapp/replies?ticketId=    what a servisan's customer wrote back, for whoever takes in
//                                         that store's customers (whatsapp/replies.ts)
//
// And WhatsApp's side, outside /v1 with no bearer token (whatsapp/incoming.ts):
//
//   GET  /whatsapp/:tenantId/:connectionId/:secret   the partner checking the address it was given
//   POST /whatsapp/:tenantId/:connectionId/:secret   what happened on a linked number
//
// The address itself is the proof: its last part is that number's own secret, never logged.
// Anything but a 2xx is sent again, so what the server could not take yet gets a 503.
import type { TenantDb } from '@bolusi/db-server';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { zUuid, type AutomaticMessagesRes, type CustomerRepliesRes } from '@bolusi/schemas';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { resolveActingUser, type ActingUser } from '../auth/acting-user.js';
import { requirePermission } from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { IdentityError } from '../identity/errors.js';
import { InMemoryRateLimitStore, perIpRateLimit } from '../middleware/rate-limit.js';
import { tenantIdFromContext } from '../tenant.js';
import { automaticStatus } from '../whatsapp/automatic.js';
import { isWebhookAddress, takeIncoming } from '../whatsapp/incoming.js';
import { customerReplies, repliedTicket } from '../whatsapp/replies.js';

function uuidQuery(c: Context<AppEnv>, name: string): string {
  const id = zUuid.safeParse(c.req.query(name));
  if (!id.success) throw new ApiError('VALIDATION_FAILED');
  return id.data;
}

export function createWhatsAppRouter(deps: ServerDeps) {
  /** Reads as the person the call proves, in one transaction of their business. */
  const asPerson = <T>(
    c: Context<AppEnv>,
    read: (db: TenantDb, actor: ActingUser) => Promise<T>,
  ): Promise<T> =>
    deps
      .forTenant(tenantIdFromContext(c), async (db) =>
        read(db, await resolveActingUser(c, db, deps.now())),
      )
      .catch((error: unknown) => {
        if (error instanceof IdentityError) throw new ApiError(error.code, error.details);
        throw error;
      });

  return new Hono<AppEnv>()
    .get('/automatic', async (c) => {
      const storeId = uuidQuery(c, 'storeId');
      const body: AutomaticMessagesRes = await asPerson(c, async (db, actor) => {
        const store = await db
          .selectFrom('stores')
          .select('id')
          .where('id', '=', storeId)
          .executeTakeFirst();
        if (store === undefined) throw new ApiError('NOT_FOUND');
        await requirePermission(db, {
          actor,
          storeId: store.id,
          permissionId: REPAIR_PERMISSION.setUncollectedDays,
        });
        return automaticStatus(db, store.id, deps.now());
      });
      return c.json(body);
    })
    .get('/replies', async (c) => {
      const ticketId = uuidQuery(c, 'ticketId');
      const body: CustomerRepliesRes = await asPerson(c, async (db, actor) => {
        const ticket = await repliedTicket(db, ticketId);
        if (ticket === undefined) throw new ApiError('NOT_FOUND');
        await requirePermission(db, {
          actor,
          storeId: ticket.storeId,
          permissionId: REPAIR_PERMISSION.intake,
        });
        return { replies: await customerReplies(db, ticket) };
      });
      return c.json(body);
    });
}

const zWebhookParams = z.object({
  tenantId: zUuid.toLowerCase(),
  connectionId: zUuid.toLowerCase(),
  secret: z.string().max(100),
});
/** Echoed back as text, so only what WhatsApp's side is known to send. */
const zVerification = z.object({
  'hub.mode': z.literal('subscribe'),
  'hub.verify_token': z.string().max(200),
  'hub.challenge': z.string().regex(/^[\w-]{1,200}$/),
});
/** Every linked number's events come from the same few addresses, old chats in bursts. */
const POSTS_PER_MINUTE_PER_IP = 3000;
/** A part of the old chats holds many messages in one post. */
const POST_MAX_BYTES = 5 * 1024 * 1024;

export function createWhatsAppWebhookRouter(deps: ServerDeps) {
  // Its own buckets: these posts must not spend the login limiter's.
  const limiter = perIpRateLimit({
    store: new InMemoryRateLimitStore(),
    capacityPerMinute: POSTS_PER_MINUTE_PER_IP,
    now: deps.now,
    clientIp: deps.clientIp,
  });
  const path = '/:tenantId/:connectionId/:secret';
  return new Hono<AppEnv>()
    .get(path, limiter, async (c) => {
      const at = zWebhookParams.safeParse(c.req.param());
      const asked = zVerification.safeParse(c.req.query());
      if (!at.success || !asked.success) return c.body(null, 401);
      const known = await isWebhookAddress(deps, at.data, asked.data['hub.verify_token']);
      return known ? c.text(asked.data['hub.challenge']) : c.body(null, 401);
    })
    .post(
      path,
      limiter,
      bodyLimit({ maxSize: POST_MAX_BYTES, onError: (c) => c.body(null, 413) }),
      async (c) => {
        const at = zWebhookParams.safeParse(c.req.param());
        if (!at.success) return c.body(null, 401);
        const outcome = await takeIncoming(deps, at.data, () => c.req.text());
        if (outcome === 'unauthorized') return c.body(null, 401);
        if (outcome === 'retry') return c.body(null, 503);
        return c.body(null, 200);
      },
    );
}
