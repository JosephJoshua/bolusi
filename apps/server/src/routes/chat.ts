// Internal chat (product-scope.md, "Internal chat"): a person's conversations, as themselves.
// Every call is for the person the request proves (auth/acting-user.ts): their own phone, their
// sign-in session on a shared device, or an owner's browser session. A device's word names nobody.
import { Hono } from 'hono';

import {
  zChatHistoryQuery,
  type ChatOverseeResponse,
  type ChatOverseenHistoryResponse,
  zChatSearchRequest,
  zChatSyncRequest,
  zUuid,
  type ChatHistoryResponse,
  type ChatPeopleResponse,
  type ChatSearchResponse,
  type ChatSyncResponse,
  type ChatVersionsResponse,
} from '@bolusi/schemas';

import { resolveActingUser } from '../auth/acting-user.js';
import { createReadWakes } from '../chat/read-wakes.js';
import {
  chatDevices,
  chatHistory,
  chatPeople,
  chatVersions,
  overseeChats,
  overseeHistory,
  searchChat,
  syncChat,
  type ChatActor,
  type ChatSent,
} from '../chat/service.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { withIdentityErrors } from '../identity/errors.js';
import { zJson } from '../middleware/validator-hook.js';
import { sendChatMessage } from '../push/fanout.js';
import { announceChange } from '../realtime/announce.js';
import { createWithTenant } from '../tenant.js';

export function createChatRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);

  const readWakes = createReadWakes({
    scheduler: deps.realtimeScheduler,
    onDue: (tenantId, conversationId, readers) => {
      deps.deliveryDispatcher.dispatch(async () => {
        const devices = await deps.forTenant(tenantId, (db) =>
          chatDevices(db, [conversationId], deps.now()),
        );
        // The one device that read it has what it read; when several did, each hears of the others.
        const told = readers.size === 1 ? devices.filter((id) => !readers.has(id)) : devices;
        if (told.length > 0) deps.pokeHub.publish([{ tenantId, storeId: null, deviceIds: told }]);
      });
    },
  });

  const actorOf = async (
    c: Parameters<typeof resolveActingUser>[0],
    db: Parameters<typeof resolveActingUser>[1],
  ): Promise<ChatActor> => {
    const acting = await resolveActingUser(c, db, deps.now());
    return {
      tenantId: acting.tenantId,
      userId: acting.userId,
      deviceId: c.get('device')?.deviceId ?? null,
    };
  };

  return new Hono<AppEnv>()
    .post('/sync', zJson(zChatSyncRequest), (c) =>
      withIdentityErrors(c, async () => {
        const request = c.req.valid('json');
        let tenantId = '';
        let deviceId: string | null = null;
        let sent: ChatSent[] = [];
        const body: ChatSyncResponse = await withTenant(c, async (db) => {
          const actor = await actorOf(c, db);
          tenantId = actor.tenantId;
          deviceId = actor.deviceId;
          // Fresh on every run of this transaction, so only what was committed is told.
          sent = [];
          return syncChat(db, actor, request, deps.now(), (one) => sent.push(one));
        });
        // After the commit: the other people's devices come and fetch what was written. A read
        // mark wakes only the devices of the people in that conversation, a few seconds later.
        const taken = new Set(
          body.results.filter((result) => result.status === 'ok').map((result) => result.changeId),
        );
        if (
          request.changes.some((change) => change.type !== 'read' && taken.has(change.changeId))
        ) {
          announceChange(deps, [{ tenantId, storeId: null }]);
        }
        for (const change of request.changes) {
          if (change.type === 'read' && taken.has(change.changeId)) {
            readWakes.read(tenantId, change.conversationId, deviceId);
          }
        }
        // A photo that is here already (sent on, or uploaded before its message) is described now.
        if (
          request.changes.some(
            (change) =>
              change.type === 'message.send' &&
              change.media.some((item) => item.kind === 'image') &&
              taken.has(change.changeId),
          )
        ) {
          deps.describeChatPhotos?.(tenantId);
        }
        // The people a new message is for are told on their phones, without a word of it.
        for (const one of sent) {
          deps.deliveryDispatcher.dispatch(() =>
            sendChatMessage(deps.pushDelivery, { tenantId, ...one }),
          );
        }
        return c.json(body);
      }),
    )
    .post('/search', zJson(zChatSearchRequest), (c) =>
      withIdentityErrors(c, async () => {
        const request = c.req.valid('json');
        const body: ChatSearchResponse = await withTenant(c, async (db) =>
          searchChat(db, await actorOf(c, db), request, deps.now()),
        );
        return c.json(body);
      }),
    )
    .get('/people', (c) =>
      withIdentityErrors(c, async () => {
        const body: ChatPeopleResponse = await withTenant(c, async (db) => {
          await actorOf(c, db);
          return chatPeople(db);
        });
        return c.json(body);
      }),
    )
    .get('/conversations/:id/messages', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        const query = zChatHistoryQuery.safeParse(c.req.query());
        if (!id.success || !query.success) throw new ApiError('VALIDATION_FAILED');
        const page = await withTenant(c, async (db) =>
          chatHistory(db, await actorOf(c, db), id.data, query.data.before, query.data.limit),
        );
        if (page === null) throw new ApiError('NOT_FOUND');
        const body: ChatHistoryResponse = page;
        return c.json(body);
      }),
    )
    .get('/all', (c) =>
      withIdentityErrors(c, async () => {
        const list = await withTenant(c, async (db) => overseeChats(db, await actorOf(c, db)));
        if (list === null) throw new ApiError('PERMISSION_DENIED');
        const body: ChatOverseeResponse = list;
        return c.json(body);
      }),
    )
    .get('/all/:id/messages', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        const query = zChatHistoryQuery.safeParse(c.req.query());
        if (!id.success || !query.success) throw new ApiError('VALIDATION_FAILED');
        const page = await withTenant(c, async (db) =>
          overseeHistory(db, await actorOf(c, db), id.data, query.data.before, query.data.limit),
        );
        if (page === null) throw new ApiError('NOT_FOUND');
        const body: ChatOverseenHistoryResponse = page;
        return c.json(body);
      }),
    )
    .get('/messages/:id/versions', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        if (!id.success) throw new ApiError('VALIDATION_FAILED');
        const versions = await withTenant(c, async (db) =>
          chatVersions(db, await actorOf(c, db), id.data),
        );
        if (versions === null) throw new ApiError('NOT_FOUND');
        const body: ChatVersionsResponse = { versions };
        return c.json(body);
      }),
    );
}
