// Internal chat (product-scope.md, "Internal chat"): a person's conversations, as themselves.
// Every call is for the person the request proves (auth/acting-user.ts): their own phone, their
// sign-in session on a shared device, or an owner's browser session. A device's word names nobody.
import { createHash } from 'node:crypto';

import { Hono, type Context } from 'hono';

import {
  CHAT_LEVEL_HEADER,
  CHAT_PRESENCE_HOLD_MS,
  zChatActiveRequest,
  zChatDayQuery,
  zChatHistoryQuery,
  zChatPresenceRequest,
  zChatTypingRequest,
  storeDayStart,
  type ChatDayResponse,
  type ChatPresence,
  type ChatTold,
  type ChatOverseeResponse,
  type ChatOverseenHistoryResponse,
  zChatOverseeSearchRequest,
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
import { SearchTooLong } from '../chat/in-time.js';
import {
  chatActive,
  chatPresence,
  chatTyping,
  maySeePresence,
  type ChatTypingBoard,
} from '../chat/presence.js';
import { createReadWakes } from '../chat/read-wakes.js';
import {
  chatDay,
  chatDevices,
  chatHistory,
  chatPeople,
  directRooms,
  chatVersions,
  overseeChats,
  overseeHistory,
  overseeSearch,
  readableAt,
  searchChat,
  syncChat,
  type ChatActor,
  type ChatSent,
} from '../chat/service.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { withIdentityErrors } from '../identity/errors.js';
import { bearerAuth } from '../middleware/auth.js';
import { zJson } from '../middleware/validator-hook.js';
import { sendChatCleared, sendChatMessage } from '../push/fanout.js';
import { announceChange } from '../realtime/announce.js';
import { createWithTenant } from '../tenant.js';

/** How often a minute one person's typing is passed on: they say it every few seconds. */
const TYPING_PER_MINUTE = 40;
/** How often a minute one person's coming and going is: once a minute, and each time they switch. */
const ACTIVE_PER_MINUTE = 12;

export function createChatRouter(deps: ServerDeps, board: ChatTypingBoard) {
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

  /** What the calling app can read of chat (schemas `CHAT_LEVEL_HEADER`). */
  const levelOf = (c: Context<AppEnv>): number => Number(c.req.header(CHAT_LEVEL_HEADER) ?? '0');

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

  /** Where the person is: their device, or their browser's own session. */
  const placeOf = (c: Context<AppEnv>, actor: ChatActor): string =>
    actor.deviceId ??
    `web:${createHash('sha256')
      .update(c.req.header('Authorization') ?? '')
      .digest('hex')
      .slice(0, 32)}`;

  return new Hono<AppEnv>()
    .post('/sync', zJson(zChatSyncRequest), (c) =>
      withIdentityErrors(c, async () => {
        const request = c.req.valid('json');
        let tenantId = '';
        let personId = '';
        let deviceId: string | null = null;
        let sent: ChatSent[] = [];
        const body: ChatSyncResponse = await withTenant(c, async (db) => {
          const actor = await actorOf(c, db);
          tenantId = actor.tenantId;
          personId = actor.userId;
          deviceId = actor.deviceId;
          // Fresh on every run of this transaction, so only what was committed is told.
          sent = [];
          return syncChat(db, actor, request, deps.now(), levelOf(c), (one) => sent.push(one));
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
        // What was sent ends its writer's typing there.
        for (const one of sent) {
          if (one.taskFor === undefined) board.say(one.conversationId, personId, false);
        }
        // What a phone still shows of a chat read elsewhere, or of a deleted message, goes.
        for (const change of request.changes) {
          if (!taken.has(change.changeId)) continue;
          const gone =
            change.type === 'read'
              ? { readBy: personId, conversationId: change.conversationId, deviceId }
              : change.type === 'message.delete'
                ? { deletedMessageId: change.messageId }
                : null;
          if (gone !== null) {
            deps.deliveryDispatcher.dispatch(() =>
              sendChatCleared(deps.pushDelivery, { tenantId, ...gone }),
            );
          }
        }
        // The people a new message is for are told on their phones (push/fanout.ts).
        for (const one of sent) {
          deps.deliveryDispatcher.dispatch(() =>
            sendChatMessage(deps.pushDelivery, { tenantId, ...one }),
          );
        }
        return c.json({ ...body, messages: readableAt(levelOf(c), body.messages) });
      }),
    )
    .post('/search', zJson(zChatSearchRequest), (c) =>
      withIdentityErrors(c, async () => {
        const request = c.req.valid('json');
        const body: ChatSearchResponse = await withTenant(c, async (db) =>
          searchChat(db, await actorOf(c, db), request, deps.now()),
        );
        return c.json({ ...body, messages: readableAt(levelOf(c), body.messages) });
      }),
    )
    .post('/active', zJson(zChatActiveRequest), (c) =>
      withIdentityErrors(c, async () => {
        const { active } = c.req.valid('json');
        const rooms = await withTenant(c, async (db) => {
          const actor = await actorOf(c, db);
          const heard = deps.perDeviceStore.consume(
            `chat-active:${actor.userId}`,
            ACTIVE_PER_MINUTE,
            deps.now(),
          );
          // Said more often than anyone comes and goes, it is taken and told to nobody.
          if (!heard.allowed) return [];
          if (!(await chatActive(db, actor, placeOf(c, actor), active, deps.now()))) return [];
          return directRooms(db, actor.userId);
        });
        for (const room of rooms) board.stir(room);
        const body: ChatTold = { ok: true };
        return c.json(body);
      }),
    )
    .post('/typing', zJson(zChatTypingRequest), (c) =>
      withIdentityErrors(c, async () => {
        const { conversationId, typing } = c.req.valid('json');
        const userId = await withTenant(c, async (db) => {
          const actor = await actorOf(c, db);
          return (await maySeePresence(db, actor, conversationId)) ? actor.userId : null;
        });
        if (userId === null) throw new ApiError('NOT_FOUND');
        // Said far more often than anyone types, it is taken and passed on to nobody.
        const heard = deps.perDeviceStore.consume(
          `chat-typing:${userId}`,
          TYPING_PER_MINUTE,
          deps.now(),
        );
        if (heard.allowed) board.say(conversationId, userId, typing);
        const body: ChatTold = { ok: true };
        return c.json(body);
      }),
    )
    .post('/presence', zJson(zChatPresenceRequest), (c) =>
      withIdentityErrors(c, async () => {
        const { conversationId, known } = c.req.valid('json');
        // Who may read it is asked before the wait and again after: a wait holds no transaction.
        const ask = () =>
          withTenant(c, async (db) => {
            const actor = await actorOf(c, db);
            const key = `${actor.userId}:${placeOf(c, actor)}`;
            if (conversationId === null) {
              const list = await chatTyping(db, actor, (id) => board.in(id));
              return { ...list, key: `${key}:list` };
            }
            const now = await chatPresence(
              db,
              actor,
              conversationId,
              board.in(conversationId),
              deps.now(),
            );
            return now === null ? null : { now, key, conversationIds: [conversationId] };
          });
        const until = deps.now() + CHAT_PRESENCE_HOLD_MS;
        let since = board.stirs();
        let answer = await ask();
        // A stir that changes nothing of what is shown (someone opened the app, and the question is
        // about who types) goes on waiting: the answer then comes the moment there is news.
        let stirred = true;
        while (stirred && answer !== null && answer.now.mark === known) {
          stirred = await board.wait(
            answer.conversationIds,
            answer.key,
            since,
            Math.max(0, until - deps.now()),
            c.req.raw.signal,
          );
          since = board.stirs();
          // The device or the session may have been taken away while this was held.
          await bearerAuth({ verifyToken: deps.verifyToken })(c, () => Promise.resolve());
          answer = await ask();
        }
        if (answer === null) throw new ApiError('NOT_FOUND');
        const body: ChatPresence = answer.now;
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
          chatHistory(db, await actorOf(c, db), id.data, query.data, levelOf(c)),
        );
        if (page === null) throw new ApiError('NOT_FOUND');
        const body: ChatHistoryResponse = {
          ...page,
          messages: readableAt(levelOf(c), page.messages),
        };
        return c.json(body);
      }),
    )
    .get('/conversations/:id/day', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        const query = zChatDayQuery.safeParse(c.req.query());
        if (!id.success || !query.success) throw new ApiError('VALIDATION_FAILED');
        const body: ChatDayResponse | null = await withTenant(c, async (db) =>
          chatDay(db, await actorOf(c, db), id.data, storeDayStart(query.data.day)),
        );
        if (body === null) throw new ApiError('NOT_FOUND');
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
    .post('/all/search', zJson(zChatOverseeSearchRequest), (c) =>
      withIdentityErrors(c, async () => {
        const request = c.req.valid('json');
        const found = await withTenant(c, async (db) =>
          overseeSearch(db, await actorOf(c, db), request),
        ).catch((error: unknown) => {
          if (error instanceof SearchTooLong) throw new ApiError('INTERNAL');
          throw error;
        });
        if (found === null) throw new ApiError('PERMISSION_DENIED');
        const body: ChatOverseenHistoryResponse = {
          ...found,
          messages: readableAt(levelOf(c), found.messages),
        };
        return c.json(body);
      }),
    )
    .get('/all/:id/messages', (c) =>
      withIdentityErrors(c, async () => {
        const id = zUuid.safeParse(c.req.param('id'));
        const query = zChatHistoryQuery.safeParse(c.req.query());
        if (!id.success || !query.success) throw new ApiError('VALIDATION_FAILED');
        const page = await withTenant(c, async (db) =>
          overseeHistory(db, await actorOf(c, db), id.data, query.data, levelOf(c)),
        );
        if (page === null) throw new ApiError('NOT_FOUND');
        const body: ChatOverseenHistoryResponse = {
          ...page,
          messages: readableAt(levelOf(c), page.messages),
        };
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
