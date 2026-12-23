// A store's automatic WhatsApp messages (whatsapp/automatic.ts), for whoever sets them there:
//
//   GET /v1/whatsapp/automatic?storeId=   the store's number, and this month's messages and cost
//
// What a servisan's customer wrote back (whatsapp/replies.ts), for whoever takes in customers there:
//
//   GET /v1/whatsapp/replies?ticketId=    the latest messages, oldest first
//
// Linking the store's number (whatsapp/linking.ts), for the main owner:
//
//   GET    /v1/whatsapp/number?storeId=       the number the store sends from, and how far linking it is
//   POST   /v1/whatsapp/number                start linking a number, or correct it
//   PUT    /v1/whatsapp/number/:id/key        the partner's key to send with
//   DELETE /v1/whatsapp/number/:id?storeId=   the store stops using it, which ends the link of its last
//
// And WhatsApp's side, outside /v1 with no bearer token (whatsapp/incoming.ts):
//
//   GET  /whatsapp/:tenantId/:connectionId/:secret   the partner checking the address it was given
//   POST /whatsapp/:tenantId/:connectionId/:secret   what happened on a linked number
//
// The address itself is the proof: its last part is that number's own secret, never logged.
// Anything but a 2xx is sent again, so what the server could not take yet gets a 503.
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import {
  zUuid,
  zWhatsAppKeyBody,
  zWhatsAppNumberBody,
  type AutomaticMessagesRes,
  type CustomerRepliesRes,
  type WhatsAppNumber,
} from '@bolusi/schemas';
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
import { zJson } from '../middleware/validator-hook.js';
import { tenantIdFromContext } from '../tenant.js';
import { automaticStatus } from '../whatsapp/automatic.js';
import { saveKey, startLinking, storeNumber, unlink } from '../whatsapp/linking.js';
import { isWebhookAddress, takeIncoming } from '../whatsapp/incoming.js';
import { customerReplies, repliedTicket } from '../whatsapp/replies.js';

function identityErrors(error: unknown): never {
  if (error instanceof IdentityError) throw new ApiError(error.code, error.details);
  throw error;
}

function idParam(c: Context<AppEnv>): string {
  const parsed = zUuid.safeParse(c.req.param('id'));
  if (!parsed.success) throw new ApiError('NOT_FOUND');
  return parsed.data;
}

export function createWhatsAppRouter(deps: ServerDeps) {
  const acting = (c: Context<AppEnv>): Promise<ActingUser> =>
    deps
      .forTenant(tenantIdFromContext(c), (db) => resolveActingUser(c, db, deps.now()))
      .catch(identityErrors);
  const router = new Hono<AppEnv>().get('/automatic', async (c) => {
    const storeId = zUuid.safeParse(c.req.query('storeId'));
    if (!storeId.success) throw new ApiError('VALIDATION_FAILED');
    const body: AutomaticMessagesRes = await deps
      .forTenant(tenantIdFromContext(c), async (db) => {
        const actor = await resolveActingUser(c, db, deps.now());
        const store = await db
          .selectFrom('stores')
          .select('id')
          .where('id', '=', storeId.data)
          .executeTakeFirst();
        if (store === undefined) throw new ApiError('NOT_FOUND');
        await requirePermission(db, {
          actor,
          storeId: store.id,
          permissionId: REPAIR_PERMISSION.setUncollectedDays,
        });
        return automaticStatus(db, store.id, deps.now());
      })
      .catch(identityErrors);
    return c.json(body);
  });
  return router
    .get('/replies', async (c) => {
      const ticketId = zUuid.safeParse(c.req.query('ticketId'));
      if (!ticketId.success) throw new ApiError('VALIDATION_FAILED');
      const body: CustomerRepliesRes = await deps
        .forTenant(tenantIdFromContext(c), async (db) => {
          const actor = await resolveActingUser(c, db, deps.now());
          const ticket = await repliedTicket(db, ticketId.data);
          if (ticket === undefined) throw new ApiError('NOT_FOUND');
          await requirePermission(db, {
            actor,
            storeId: ticket.storeId,
            permissionId: REPAIR_PERMISSION.intake,
          });
          return { replies: await customerReplies(db, ticket, actor.userId) };
        })
        .catch(identityErrors);
      return c.json(body);
    })
    .get('/number', async (c) => {
      const storeId = zUuid.safeParse(c.req.query('storeId'));
      if (!storeId.success) throw new ApiError('VALIDATION_FAILED');
      return c.json(await storeNumber(deps, await acting(c), storeId.data));
    })
    .post('/number', zJson(zWhatsAppNumberBody), async (c) => {
      const body: WhatsAppNumber = await startLinking(deps, await acting(c), c.req.valid('json'));
      return c.json(body);
    })
    .put('/number/:id/key', zJson(zWhatsAppKeyBody), async (c) => {
      const { apiKey } = c.req.valid('json');
      const body: WhatsAppNumber = await saveKey(deps, await acting(c), idParam(c), apiKey);
      return c.json(body);
    })
    .delete('/number/:id', async (c) => {
      const storeId = zUuid.safeParse(c.req.query('storeId'));
      if (!storeId.success) throw new ApiError('VALIDATION_FAILED');
      await unlink(deps, await acting(c), idParam(c), storeId.data);
      return c.body(null, 204);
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
