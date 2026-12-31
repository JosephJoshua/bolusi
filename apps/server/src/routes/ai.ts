// AI (docs/ai.md). Budgets: what AI cost this month and the owner's monthly limits. Whoever may set
// role limits sets these, the same way: the business's own limit, a feature's and a person's need
// that power business-wide (the main owner); a store's needs it at that store.
//
// Reading paper (a supplier nota, an opname count sheet): a photo already uploaded from this store
// is read by a model into a form for the person to check. It needs the "read paper with AI" switch
// at the store, spends the business's AI budget, and is kept, so the same photo read again costs
// nothing.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import {
  AI_CHARTS_MAX,
  AI_FEATURES,
  ChartSpec,
  type ChartsRes,
  SaveChartReq,
  AiUsageRes,
  PutAiLimitReq,
  ReadCountSheetReq,
  CheckHandoverPhotoReq,
  CheckHandoverPhotoRes,
  ReadPriceListReq,
  ReadPriceListRes,
  ReadCountSheetRes,
  AskReq,
  type AskEvent,
  type AskRes,
  ConversationsReq,
  LearningReq,
  ReminderReq,
  ReminderSwitchReq,
  type RemindersRes,
  MemoriesSeenReq,
  type MemoriesRes,
  TurnFeedbackReq,
  FindingVerdictReq,
  ReadKtpReq,
  ReadKtpRes,
  TranscribeReq,
  type TranscribeRes,
  MeasureReq,
  SummaryReq,
  SummaryOpenReq,
  type SummaryRes,
  OverviewRecordsReq,
  OverviewReq,
  MonthCloseReq,
  TaxSettingsReq,
  AheadReq,
  AheadSettings,
  AheadSpendReq,
  type AheadRes,
  ReportReq,
  isBookReport,
  StatementElsewhereReq,
  StockElsewhereReq,
  type OftenFaultyRes,
  type OverviewRes,
  ReadOrderReq,
  ReadOrderRes,
  ReadReceiptReq,
  ReadReceiptRes,
  ReadNotaReq,
  ReadNotaRes,
  type AiLimitScope,
  type MeasureRes,
  storeDayOf,
  draftsSent,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';

import { requireDevice } from '../auth/principal.js';
import { AiBudgetError, limitKey, loadLimits, monthOf, monthSpend } from '../ai/budget.js';
import { switchedIn } from '../ai/trace.js';
import { RunningAsk, RunningAsks, type AskKey, type AskListener } from '../ai/running-asks.js';
import {
  answerAs,
  askPerson,
  keeperOf,
  scopeOf,
  withRoles,
  type AskingScope,
} from '../ai/asking.js';
import {
  askedBytes,
  dropAsked,
  dropUnkept,
  ownsPhoto,
  photoParts,
  photosAgain,
  photosIn,
  storePhotos,
} from '../ai/ask-photos.js';
import { filesAgain, filesIn, readAsked, storeFiles } from '../ai/ask-files.js';
import { createFileReader } from '../files/reader.js';
import {
  forgetMemory,
  keeps,
  learningOf,
  memoriesOf,
  sawMemories,
  shareMemory,
  switchLearning,
} from '../ai/memories.js';
import { mayCount, runMeasure } from '../ai/catalog.js';
import { chartQuery } from '../ai/charts.js';
import { overviewRecords } from '../ai/overview-records.js';
import { overviewCards } from '../ai/overview.js';
import { closeMonth, reopenMonth, runReport } from '../reports/reports.js';
import {
  aheadSettings,
  aheadStores,
  countAhead,
  saveAheadSettings,
  spendAhead,
} from '../reports/ahead.js';
import { keepsAllBooks, saveTaxSettings, taxSettings } from '../reports/tax.js';
import {
  answerKept,
  conversationHistory,
  deleteConversation,
  dropDrafts,
  holdConversation,
  keepSummary,
  keepTurn,
  listConversations,
  rateTurn,
  readConversation,
} from '../ai/conversations.js';
import { checkCountSheet, countSheetRequest } from '../ai/count-sheet.js';
import {
  AiAbortedError,
  AiUnavailableError,
  type AiRequest,
  type AiRunOptions,
} from '../ai/gateway.js';
import { checkNota, notaDoubts, notaRequest, notaRereadRequest } from '../ai/nota.js';
import { intakePhotoOf, lookAtHandoverPhoto } from '../ai/handover-photo-check.js';
import { checkPriceList, priceListRequest } from '../ai/price-list.js';
import type { AiPart } from '../ai/providers.js';
import { orderRequest } from '../ai/order-read.js';
import {
  deleteReminder,
  remindersOf,
  sawReminder,
  startReminder,
  switchReminder,
} from '../ai/reminders.js';
import { checkReceipt, receiptRequest } from '../ai/receipt.js';
import { judgeFinding, visibleFindings } from '../ai/look.js';
import { judgeWeekFinding, visibleWeek } from '../ai/weekly.js';
import { daySummary, summaryAnswer, summaryTitle } from '../ai/summary.js';
import { ktpRequest } from '../ai/ktp.js';
import { transcribeRequest } from '../ai/voice.js';
import { resolveActingUser } from '../auth/acting-user.js';
import {
  requireDecisionProof,
  requirePermission,
  requirePermissionInStores,
  storesGranting,
} from '../auth/permissions.js';
import type { ServerDeps } from '../deps.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { streamToBytes, type BlobStore } from '../media/blob-store.js';
import { mayReadMedia } from '../media/reads.js';
import { sweepUnnamedMedia } from '../media/sweep.js';
import { personalDeviceReadSet } from '../sync/read-set.js';
import { mediaBlobStore } from '../media/config.js';
import { appendAudit } from '../identity/audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { zJson, zQuery } from '../middleware/validator-hook.js';
import { FAULT_DAYS, readOftenFaulty, type OftenFaulty } from '../reports/often-faulty.js';
import { lateDevices } from '../money/late-devices.js';
import { statementElsewhere } from '../money/statement-elsewhere.js';
import { stockElsewhere } from '../stock/elsewhere.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';
import { uuidv7 } from '../uuidv7.js';

/** No AI is set up on this server, so asking again later changes nothing. */
const AI_OFF = { off: true } as const;

const toRp = (milli: number): number => Math.ceil(milli / 1000);

/** The photo types a model is sent; the media upload already checked the bytes are what they say. */
/** What a kept reading is of; the `ai_reads.kind` check holds the same list. */
type AiReadKind = 'nota' | 'countSheet' | 'receipt' | 'order' | 'priceList';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const READABLE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function createAiRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);
  const blobStore: BlobStore = mediaBlobStore();
  const readFile = createFileReader();

  /** What the acting person may ask AI about (ai/asking.ts). */
  async function askingScope(c: Context<AppEnv>, db: TenantDb, gate?: string | readonly string[]) {
    const { userId, provesDecisions } = await resolveActingUser(c, db, deps.now());
    return scopeOf(db, { userId, tenantId: tenantIdFromContext(c), provesDecisions }, gate);
  }

  /** A store day's summary as the person may read it: the counted figures and the AI's findings. */
  async function summaryFor(db: TenantDb, day: string, scope: AskingScope): Promise<SummaryRes> {
    const summary = await daySummary(db, day, scope.readable, deps.now());
    const findings = await visibleFindings(db, day, scope);
    const week = await visibleWeek(db, day, scope.actor);
    return {
      ...summary,
      ...(findings.length === 0 ? {} : { findings }),
      ...(week === null ? {} : { week }),
    };
  }

  /** One model call for the assistant (or a pasted order), its failures as the API says them. */
  async function assistantCall<T>(
    caller: { tenantId: string; storeId: string; userId: string },
    request: AiRequest<T>,
    feature: 'assistant' | 'voice' | 'scan' = 'assistant',
    options?: AiRunOptions,
  ): Promise<T> {
    const ai = deps.ai;
    if (ai === undefined) throw new ApiError('AI_UNAVAILABLE', AI_OFF);
    try {
      return (await ai.run(caller, feature, request, options)).value;
    } catch (error) {
      if (error instanceof AiBudgetError) {
        throw new ApiError('AI_BUDGET_USED', { scope: error.scope, scopeId: error.scopeId });
      }
      if (error instanceof AiUnavailableError) throw new ApiError('AI_UNAVAILABLE');
      throw error;
    }
  }

  /**
   * Reads what a question needs, the conversation and files it came with, and gives what answers
   * and keeps it, telling `follow` how far it is. Nothing is kept once `signal` aborts.
   */
  async function toAnswer(
    c: Context<AppEnv>,
    req: AskReq,
    signal: AbortSignal,
  ): Promise<(follow: AskListener) => Promise<AskRes>> {
    const tenantId = tenantIdFromContext(c);
    const storeId = requireDevice(c).storeId;
    if (storeId === null) throw new ApiError('PERMISSION_DENIED');
    const { app = 'phone', question, conversationId, offered, photos = [], files = [] } = req;
    const sent = photoParts(photos);
    const { person, turns } = await withTenant(c, async (db) => {
      const scope = await askingScope(c, db);
      // A follow-up reads its conversation's earlier questions; another person's is not found.
      const earlier =
        conversationId === undefined
          ? []
          : await conversationHistory(db, scope.actor, conversationId, scope.readable);
      if (earlier === null) throw new ApiError('NOT_FOUND');
      const person = await askPerson(db, scope, storeId, deps.now(), app);
      return { person, turns: earlier };
    });
    const again = await photosAgain(blobStore, tenantId, turns);
    const filesRead = await filesAgain(blobStore, tenantId, turns);
    const history = turns.map((turn) => ({
      ...turn,
      photos: again.get(turn.turnId) ?? [],
      filesRead: filesRead.get(turn.turnId) ?? [],
    }));
    const sentFiles = await readAsked(
      readFile,
      files,
      { tenantId, userId: person.userId },
      deps.now(),
      signal,
    );
    const caller = { tenantId, storeId, userId: person.userId };

    return async (follow) => {
      const { answer: words, ...answered } = await answerAs(
        deps,
        {
          question,
          history,
          person,
          scope: (db) => askingScope(c, db),
          photos: sent,
          files: sentFiles,
        },
        {
          call: (request, onText) =>
            assistantCall(caller, request, 'assistant', {
              onText,
              signal,
            }),
          step: follow.step,
          text: follow.text,
        },
      );
      // Stopped as the last tool ran: nothing is kept of it.
      if (signal.aborted) throw new AiAbortedError();
      const today = storeDayOf(deps.now());
      const photoIds = await storePhotos(blobStore, tenantId, sent, deps.now());
      const fileIds = sentFiles.map(({ id }) => id);
      await storeFiles(blobStore, tenantId, sentFiles).catch(async (error: unknown) => {
        await dropUnkept(blobStore, tenantId, photoIds);
        throw error;
      });
      const switched = switchedIn(answered.trace);
      const kept = await withTenant(c, async (db) => {
        for (const [id, on] of switched) {
          await switchReminder(db, person.userId, id, on, deps.now());
        }
        const turn = await keepTurn(db, {
          tenantId,
          keeper: await keeperOf(db, person.userId),
          conversationId,
          turnId: req.askId,
          question,
          offered,
          answer: words,
          ...answered,
          photoIds,
          files: sentFiles,
          today,
          now: deps.now(),
        });
        // Stopped until the last moment, nothing of it stands: no reminder switched either.
        if (signal.aborted) throw new AiAbortedError();
        return turn;
      }).catch(async (error: unknown) => {
        await dropUnkept(blobStore, tenantId, [...photoIds, ...fileIds]);
        throw error;
      });
      return {
        answer: words,
        sources: [...answered.sources],
        today,
        conversationId: kept.conversationId,
        turnId: kept.turnId,
        followUps: [...answered.followUps],
        ...(answered.choices.length === 0 ? {} : { choices: [...answered.choices] }),
        ...draftsSent(answered.drafts),
        ...(answered.dropped.length === 0 ? {} : { dropped: [...answered.dropped] }),
        ...(switched.size === 0 ? {} : { switched: [...switched.keys()] }),
        ...(kept.remembered.length === 0 ? {} : { remembered: [...kept.remembered] }),
        ...(kept.forgot.length === 0 ? {} : { forgot: [...kept.forgot] }),
      } satisfies AskRes;
    };
  }

  const asks = new RunningAsks(deps.now);

  /** The acting person's question under the id their device gave it. */
  async function askKeyOf(c: Context<AppEnv>, askId: string): Promise<AskKey> {
    if (!UUID.test(askId)) throw new ApiError('NOT_FOUND');
    const { userId } = await withTenant(c, (db) => askingScope(c, db));
    return { tenantId: tenantIdFromContext(c), userId, askId };
  }

  /** The answer a question was kept with, as it is read again; null when there is none. */
  async function keptAnswer(c: Context<AppEnv>, { askId }: AskKey): Promise<AskRes | null> {
    return withTenant(c, async (db) => {
      const scope = await askingScope(c, db);
      return answerKept(db, scope.actor, askId, scope.readable, requireDevice(c).storeId);
    });
  }

  /** Streams an answer being worked out (AskEvent): what it is doing, its words, then the whole. */
  const stream = (c: Context<AppEnv>, ask: RunningAsk): Response =>
    streamSSE(c, async (out) => {
      const send = (event: AskEvent) => out.writeSSE({ data: JSON.stringify(event) });
      let writing: Promise<void> = Promise.resolve();
      let lastText = '';
      const leave = ask.follow({
        step: (step) => {
          writing = writing.then(() => send({ type: 'step', step }));
        },
        text: (text) => {
          if (text === lastText) return;
          lastText = text;
          writing = writing.then(() => send({ type: 'text', text }));
        },
      });
      try {
        const res = await ask.answered;
        await writing;
        await send({ type: 'done', res });
      } catch (error) {
        if (error instanceof AiAbortedError || ask.stopped) return;
        const known = error instanceof ApiError ? error : new ApiError('AI_UNAVAILABLE');
        if (!(error instanceof ApiError)) console.error('ask stream failed', error);
        await writing;
        await send({
          type: 'error',
          error: {
            code: known.code,
            ...(known.details === undefined ? {} : { details: known.details }),
          },
        });
      } finally {
        leave();
      }
    });

  const streams = (c: Context<AppEnv>): boolean =>
    (c.req.header('Accept') ?? '').includes('text/event-stream');

  /** The question of this id, already asked: followed as it is answered, or as it was kept. */
  async function askedBefore(c: Context<AppEnv>, key: AskKey): Promise<Response | null> {
    const running = await asks.find(key);
    if (running !== null) {
      return streams(c) ? stream(c, running) : c.json(await running.answered);
    }
    const kept = await keptAnswer(c, key);
    return kept === null ? null : c.json(kept);
  }

  /** A pasted order: the same permission and budget as a photo, with nothing to keep. */
  async function readText(c: Context<AppEnv>, text: string): Promise<Response> {
    const device = requireDevice(c);
    const tenantId = tenantIdFromContext(c);
    const storeId = device.storeId;
    if (storeId === null) throw new ApiError('PERMISSION_DENIED');
    const userId = await withTenant(c, async (db) => {
      const acting = await resolveActingUser(c, db, deps.now());
      await requirePermission(db, {
        actor: acting,
        storeId,
        permissionId: PLATFORM_PERMISSION.aiScan,
      });
      return acting.userId;
    });
    const reading = await assistantCall(
      { tenantId, storeId, userId },
      orderRequest({ kind: 'text', text }),
      'scan',
    );
    return c.json(ReadOrderRes.parse({ reading }));
  }

  /** The photos being read now, by business, kind and photo. */
  const beingRead = new Map<string, Promise<unknown>>();

  /**
   * Reads one photo of paper with the scan models: the asker needs the switch at this store, the
   * photo must be this store's and uploaded whole, and the answer is kept under `kind` so asking
   * again costs nothing.
   */
  async function readPhoto<T, R>(
    c: Context<AppEnv>,
    mediaId: string,
    reader: {
      kind: AiReadKind;
      request: (photo: AiPart & { kind: 'image' }) => AiRequest<T>;
      check: (reading: T) => R;
      res: z.ZodType<R>;
      /**
       * A second look by the stronger model when the first reading leaves `doubts`: the reading
       * with fewer is kept. Without budget or a model for it, the first reading stands.
       */
      reread?: {
        doubts: (checked: R) => number;
        request: (photo: AiPart & { kind: 'image' }, first: R) => AiRequest<T>;
      };
    },
  ): Promise<Response> {
    const device = requireDevice(c);
    const tenantId = tenantIdFromContext(c);
    const storeId = device.storeId;
    if (storeId === null) throw new ApiError('PERMISSION_DENIED');

    // Who asks, whether they may, and the photo: one this store can see, uploaded whole.
    const found = await withTenant(c, async (db) => {
      const acting = await resolveActingUser(c, db, deps.now());
      await requirePermission(db, {
        actor: acting,
        storeId,
        permissionId: PLATFORM_PERMISSION.aiScan,
      });
      const media = await db
        .selectFrom('media')
        .select(['id', 'deviceId', 'storeId', 'status', 'mimeType', 'storageKey'])
        .where('id', '=', mediaId)
        .executeTakeFirst();
      if (
        media === undefined ||
        media.status !== 'complete' ||
        media.storageKey === null ||
        (media.storeId !== null && media.storeId !== storeId) ||
        // A photo just taken here, or one a change the asker may read names (media/reads.ts).
        !(await mayReadMedia(db, deps.readScope, media, {
          deviceId: device.deviceId,
          readSet: await personalDeviceReadSet(
            db,
            tenantId,
            acting.userId,
            storeId,
            deps.readScope,
          ),
        }))
      ) {
        throw new ApiError('NOT_FOUND');
      }
      if (!READABLE_MIME.has(media.mimeType)) throw new ApiError('VALIDATION_FAILED');
      const kept = await db
        .selectFrom('aiReads')
        .select('result')
        .where('mediaId', '=', mediaId)
        .where('kind', '=', reader.kind)
        .executeTakeFirst();
      return { userId: acting.userId, media, kept: kept?.result };
    });
    if (found.kept !== undefined) return c.json(reader.res.parse(found.kept));

    // Asked twice at once (two devices, a tap repeated), it is read and paid for once.
    const key = `${tenantId}:${reader.kind}:${mediaId}`;
    const others = beingRead.get(key);
    if (others !== undefined) {
      try {
        return c.json(reader.res.parse(await others));
      } catch (error) {
        // The limit reached was that asker's own, which says nothing about this one's.
        if (!(error instanceof ApiError && error.code === 'AI_BUDGET_USED')) throw error;
      }
    }
    const running = beingRead.get(key) ?? readNow().finally(() => beingRead.delete(key));
    beingRead.set(key, running);
    return c.json(reader.res.parse(await running));

    async function readNow(): Promise<unknown> {
      const ai = deps.ai;
      if (ai === undefined) throw new ApiError('AI_UNAVAILABLE', AI_OFF);
      const bytes = await streamToBytes(await blobStore.getStream(found.media.storageKey!));
      const photo = {
        kind: 'image',
        mimeType: found.media.mimeType,
        base64: Buffer.from(bytes).toString('base64'),
      } as const;
      const caller = { tenantId, storeId, userId: found.userId };
      let result;
      try {
        result = await ai.run(caller, 'scan', reader.request(photo));
      } catch (error) {
        if (error instanceof AiBudgetError) {
          throw new ApiError('AI_BUDGET_USED', { scope: error.scope, scopeId: error.scopeId });
        }
        if (error instanceof AiUnavailableError) throw new ApiError('AI_UNAVAILABLE');
        throw error;
      }

      let body = reader.check(result.value);
      let costMilliRp = result.costMilliRp;
      let model = result.model;
      const doubts = reader.reread?.doubts(body) ?? 0;
      if (reader.reread !== undefined && doubts > 0) {
        try {
          const second = await ai.run(caller, 'scanReread', reader.reread.request(photo, body));
          costMilliRp += second.costMilliRp;
          const again = reader.check(second.value);
          if (reader.reread.doubts(again) < doubts) {
            body = again;
            model = second.model;
          }
        } catch (error) {
          if (!(error instanceof AiBudgetError) && !(error instanceof AiUnavailableError))
            throw error;
        }
      }
      await withTenant(c, (db) =>
        db
          .insertInto('aiReads')
          .values({
            tenantId,
            mediaId,
            kind: reader.kind,
            result: JSON.stringify(body),
            model,
            costMrp: String(costMilliRp),
            readBy: found.userId,
            createdAt: String(deps.now()),
          })
          .onConflict((oc) => oc.columns(['tenantId', 'mediaId', 'kind']).doNothing())
          .execute(),
      );
      // Old photos nothing names go meanwhile; a failed sweep is retried by the next reading.
      try {
        const files = await withTenant(c, (db) => sweepUnnamedMedia(db, tenantId, deps.now()));
        for (const key of files) await blobStore.delete(key);
      } catch (error) {
        console.error('unnamed media not cleared', { tenantId, error });
      }
      return body;
    }
  }

  return (
    new Hono<AppEnv>()
      .get('/usage', (c) =>
        withIdentityErrors(c, async () => {
          const tenantId = tenantIdFromContext(c);
          const now = deps.now();
          const body = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, now);
            const granted = await storesGranting(db, {
              userId: acting.userId,
              tenantId,
              permissionId: PERM.limitManage,
            });
            if (!granted.tenantWide && granted.storeIds.length === 0) {
              throw new ApiError('PERMISSION_DENIED');
            }
            const [limits, spend] = [await loadLimits(db), await monthSpend(db, now)];
            const limit = (scope: AiLimitScope, id: string) =>
              limits.get(limitKey(scope, id)) ?? null;
            const storeNames =
              granted.storeIds.length === 0
                ? []
                : await db
                    .selectFrom('stores')
                    .select(['id', 'name'])
                    .where('id', 'in', granted.storeIds)
                    .execute();
            const storeName = new Map(storeNames.map((store) => [store.id, store.name]));
            const stores = granted.storeIds.map((storeId) => ({
              storeId,
              name: storeName.get(storeId) ?? '',
              limitRp: limit('store', storeId),
              spentRp: toRp(spend.byStore.get(storeId) ?? 0),
            }));
            if (!granted.tenantWide) return { month: monthOf(now).label, stores };
            // Everyone who may still use AI, so a limit can be set before they spend; someone gone
            // stays listed while they have a limit or spent this month.
            const users = await db
              .selectFrom('users')
              .select(['id', 'name', 'status'])
              .where('isSystem', '=', false)
              .orderBy('name')
              .execute();
            return {
              month: monthOf(now).label,
              business: { limitRp: limit('business', ''), spentRp: toRp(spend.all) },
              stores,
              features: AI_FEATURES.map((feature) => ({
                feature,
                limitRp: limit('feature', feature),
                spentRp: toRp(spend.byFeature.get(feature) ?? 0),
              })),
              users: users.flatMap((u) => {
                const limitRp = limit('user', u.id);
                const spentRp = toRp(spend.byUser.get(u.id) ?? 0);
                return u.status === 'active' || limitRp !== null || spentRp > 0
                  ? [{ userId: u.id, name: u.name, limitRp, spentRp }]
                  : [];
              }),
            };
          });
          return c.json(AiUsageRes.parse(body));
        }),
      )
      .put('/limits', zJson(PutAiLimitReq), (c) =>
        withIdentityErrors(c, async () => {
          const body = c.req.valid('json');
          const tenantId = tenantIdFromContext(c);
          const t = deps.now();
          const scopeId = body.scope === 'business' ? '' : body.scopeId;
          await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, t);
            // A store's limit needs the power at that store; every other one, business-wide.
            const stores: string[] = [];
            if (body.scope === 'store') {
              const store = await db
                .selectFrom('stores')
                .select('id')
                .where('id', '=', scopeId)
                .executeTakeFirst();
              if (store === undefined) throw new ApiError('PERMISSION_DENIED');
              stores.push(store.id);
            }
            if (body.scope === 'user') {
              const user = await db
                .selectFrom('users')
                .select('id')
                .where('id', '=', scopeId)
                .executeTakeFirst();
              if (user === undefined) throw new ApiError('PERMISSION_DENIED');
            }
            await requirePermissionInStores(
              db,
              { actor: acting, permissionId: PERM.limitManage },
              stores,
            );

            const before = await db
              .selectFrom('aiLimits')
              .select('monthlyRp')
              .where('scope', '=', body.scope)
              .where('scopeId', '=', scopeId)
              .executeTakeFirst();
            if (body.monthlyRp === null) {
              await db
                .deleteFrom('aiLimits')
                .where('scope', '=', body.scope)
                .where('scopeId', '=', scopeId)
                .execute();
            } else {
              await db
                .insertInto('aiLimits')
                .values({
                  tenantId,
                  scope: body.scope,
                  scopeId,
                  monthlyRp: String(body.monthlyRp),
                  updatedBy: acting.userId,
                  updatedAt: String(t),
                })
                .onConflict((oc) =>
                  oc.columns(['tenantId', 'scope', 'scopeId']).doUpdateSet({
                    monthlyRp: String(body.monthlyRp),
                    updatedBy: acting.userId,
                    updatedAt: String(t),
                  }),
                )
                .execute();
            }
            await appendAudit(db, tenantId, {
              actorUserId: acting.userId,
              action: 'ai_limits.changed',
              entityType: 'ai_limit',
              // A feature is no record: its name rides in the before/after.
              entityId:
                body.scope === 'business' ? tenantId : body.scope === 'feature' ? null : scopeId,
              before: {
                scope: body.scope,
                scopeId,
                monthlyRp: before === undefined ? null : Number(before.monthlyRp),
              },
              after: { scope: body.scope, scopeId, monthlyRp: body.monthlyRp },
              at: t,
            });
          });
          return c.json({ scope: body.scope, scopeId, monthlyRp: body.monthlyRp });
        }),
      )
      .post('/read/nota', zJson(ReadNotaReq), (c) =>
        withIdentityErrors(c, () =>
          readPhoto(c, c.req.valid('json').mediaId, {
            kind: 'nota',
            request: notaRequest,
            reread: { doubts: notaDoubts, request: notaRereadRequest },
            check: checkNota,
            res: ReadNotaRes,
          }),
        ),
      )
      .post('/read/count-sheet', zJson(ReadCountSheetReq), (c) =>
        withIdentityErrors(c, () =>
          readPhoto(c, c.req.valid('json').mediaId, {
            kind: 'countSheet',
            request: countSheetRequest,
            check: checkCountSheet,
            res: ReadCountSheetRes,
          }),
        ),
      )
      .post('/read/price-list', zJson(ReadPriceListReq), (c) =>
        withIdentityErrors(c, () =>
          readPhoto(c, c.req.valid('json').mediaId, {
            kind: 'priceList',
            request: priceListRequest,
            check: checkPriceList,
            res: ReadPriceListRes,
          }),
        ),
      )
      // A KTP read for a device with no text reader; whoever may keep one for a customer may ask.
      .post('/read/ktp', zJson(ReadKtpReq), (c) =>
        withIdentityErrors(c, async () => {
          const tenantId = tenantIdFromContext(c);
          const storeId = requireDevice(c).storeId;
          if (storeId === null) throw new ApiError('PERMISSION_DENIED');
          const photo = c.req.valid('json');
          const userId = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await requirePermission(db, {
              actor: acting,
              storeId,
              permissionId: SALES_PERMISSION.sell,
            });
            return acting.userId;
          });
          const reading = await assistantCall(
            { tenantId, storeId, userId },
            ktpRequest(photo),
            'scan',
          );
          return c.json(ReadKtpRes.parse(reading), 200);
        }),
      )
      // The counter's warning before a phone leaves (ai/handover-photo-check.ts): the handover
      // photo just taken here, held against the servisan's intake photo. Whoever may hand a phone
      // over may ask, with or without the AI scan switch; the store pays, never the person. The
      // look is kept, so the server's own check of the saved handover pays nothing more.
      .post('/check/handover-photo', zJson(CheckHandoverPhotoReq), (c) =>
        withIdentityErrors(c, async () => {
          const device = requireDevice(c);
          const tenantId = tenantIdFromContext(c);
          const storeId = device.storeId;
          if (storeId === null) throw new ApiError('PERMISSION_DENIED');
          const { ticketId, mediaId } = c.req.valid('json');
          const found = await withTenant(c, async (db) => {
            const acting = await resolveActingUser(c, db, deps.now());
            await requirePermission(db, {
              actor: acting,
              storeId,
              permissionId: REPAIR_PERMISSION.handover,
            });
            const ticket = await db
              .selectFrom('repairTickets')
              .select('id')
              .where('id', '=', ticketId)
              .where('storeId', '=', storeId)
              .executeTakeFirst();
            const media = await db
              .selectFrom('media')
              .select(['id', 'status', 'mimeType', 'storageKey'])
              .where('id', '=', mediaId)
              // Only a photo this device took: the one its handover form holds.
              .where('deviceId', '=', device.deviceId)
              .executeTakeFirst();
            if (
              ticket === undefined ||
              media === undefined ||
              media.status !== 'complete' ||
              media.storageKey === null
            ) {
              throw new ApiError('NOT_FOUND');
            }
            if (!READABLE_MIME.has(media.mimeType)) throw new ApiError('VALIDATION_FAILED');
            return {
              userId: acting.userId,
              handover: { mediaId, mimeType: media.mimeType, storageKey: media.storageKey },
              intake: await intakePhotoOf(db, ticketId),
            };
          });
          // Nothing to hold it against: nothing to say.
          if (found.intake === null) throw new ApiError('NOT_FOUND');
          const ai = deps.ai;
          if (ai === undefined) throw new ApiError('AI_UNAVAILABLE', AI_OFF);
          try {
            const look = await lookAtHandoverPhoto(
              { forTenant: deps.forTenant, now: deps.now, blobStore },
              ai,
              { tenantId, storeId, userId: null },
              found.userId,
              found.intake,
              found.handover,
            );
            return c.json(CheckHandoverPhotoRes.parse(look));
          } catch (error) {
            if (error instanceof AiBudgetError) {
              throw new ApiError('AI_BUDGET_USED', { scope: error.scope, scopeId: error.scopeId });
            }
            if (error instanceof AiUnavailableError) throw new ApiError('AI_UNAVAILABLE');
            throw error;
          }
        }),
      )
      // A figure from the business catalog (ai/catalog.ts), for the assistant and saved charts: only
      // stores where the person may both ask AI and read what the measure counts.
      .post('/measure', zJson(MeasureReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            return c.json(await runMeasure(db, c.req.valid('json'), scope.readable, deps.now()));
          }),
        ),
      )
      // Beranda's built-in cards for a period, each counted now as the person (ai/overview.ts).
      // Counted, never asked of a model: Beranda's own switch opens it, AI or not.
      .post('/overview', zJson(OverviewReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db, PLATFORM_PERMISSION.viewOverview);
            const now = deps.now();
            const today = storeDayOf(now);
            const { period, storeId } = c.req.valid('json');
            const overview = await overviewCards(
              db,
              { period, storeId, today, now },
              scope.readable,
            );
            return c.json({
              today,
              deviceStoreId: requireDevice(c).storeId,
              ...overview,
            } satisfies OverviewRes);
          }),
        ),
      )
      // The records one Beranda figure counts (ai/overview-records.ts), for the same days and stores.
      .post('/overview/records', zJson(OverviewRecordsReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db, PLATFORM_PERMISSION.viewOverview);
            const now = deps.now();
            return c.json(
              await overviewRecords(db, c.req.valid('json'), await withRoles(db, scope), {
                today: storeDayOf(now),
                now,
                deviceStoreId: requireDevice(c).storeId,
              }),
            );
          }),
        ),
      )
      // Laporan (reports/reports.ts): a fixed report for a period beside the one before, counted
      // now as the person, in the stores where they may open Beranda; each column read only where
      // they hold its own permission. The bookkeeping ones also open for whoever reads a store's books
      // (`platform.read_books`), with nothing behind their figures.
      .post('/reports', zJson(ReportReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const req = c.req.valid('json');
            const asBooks = isBookReport(req.report) && req.open === undefined;
            const scope = await askingScope(c, db, [
              PLATFORM_PERMISSION.viewOverview,
              ...(asBooks ? [PLATFORM_PERMISSION.readBooks] : []),
            ]);
            const now = deps.now();
            return c.json(
              await runReport(
                db,
                req,
                scope.storeIds,
                scope.readable,
                now,
                storeDayOf(now),
                asBooks ? await scope.readable(PLATFORM_PERMISSION.readBooks) : [],
                requireDevice(c).storeId,
              ),
            );
          }),
        ),
      )
      // Stok di toko lain (stock/elsewhere.ts): whoever reads Barang at a store sees how many of a
      // part every store holds, so they know whom to ask; pieces only, never a cost.
      .post('/stock/elsewhere', zJson(StockElsewhereReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            await askingScope(c, db, INVENTORY_PERMISSION.read);
            return c.json(await stockElsewhere(db, c.req.valid('json').itemIds, deps.now()));
          }),
        ),
      )
      // A bank account's statement (money/statement-elsewhere.ts): what every store using it
      // recorded into it, for someone who may tick payments at all of them.
      .post('/statement/elsewhere', zJson(StatementElsewhereReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db, MONEY_PERMISSION.checkPayments);
            const answer = await statementElsewhere(
              db,
              scope,
              c.req.valid('json'),
              deps.now(),
              requireDevice(c),
            );
            return c.json(answer);
          }),
        ),
      )
      // Tutup kas (money/late-devices.ts): which other device's cash sales may still be missing from
      // this store's drawer, for whoever counts it.
      .get('/cash/late-devices', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const { deviceId, storeId } = requireDevice(c);
            const scope = await askingScope(c, db, MONEY_PERMISSION.countCash);
            if (
              storeId === null ||
              !(await scope.readable(MONEY_PERMISSION.countCash)).includes(storeId)
            ) {
              throw new ApiError('PERMISSION_DENIED');
            }
            return c.json(await lateDevices(db, { deviceId, storeId }, deps.now()));
          }),
        ),
      )
      // Sering rusak (reports/often-faulty.ts): whoever orders parts sees which parts and suppliers
      // keep coming back faulty across the business; counts only.
      .get('/stock/often-faulty', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            await askingScope(c, db, PURCHASING_PERMISSION.buy);
            const found = await readOftenFaulty(db, deps.now());
            const of = (kind: OftenFaulty['kind']) =>
              found
                .filter((one) => one.kind === kind)
                .map(({ id, faulty, used }) => ({ id, faulty, used }));
            return c.json({
              days: FAULT_DAYS,
              items: of('item'),
              suppliers: of('supplier'),
            } satisfies OftenFaultyRes);
          }),
        ),
      )
      // Tutup bulan (reports/months.ts): an owner who keeps every store's books closes a month, or
      // opens the last closed one again, proving it with the approval PIN on a shared device (as
      // for money through an account); both are kept in the audit.
      .post('/reports/month', zJson(MonthCloseReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const tenantId = tenantIdFromContext(c);
            const scope = await askingScope(c, db, PLATFORM_PERMISSION.viewOverview);
            const body = c.req.valid('json');
            // Who may not close months is refused as such, never sent to the approval PIN.
            const stores = (await db.selectFrom('stores').select('id').execute()).map(
              (store) => store.id,
            );
            if (!(await keepsAllBooks(scope.readable, stores))) {
              throw new ApiError('PERMISSION_DENIED');
            }
            requireDecisionProof(scope.actor, MONEY_PERMISSION.recordAccountMoney);
            const now = deps.now();
            const args = {
              month: body.month,
              userId: scope.userId,
              readable: scope.readable,
              nowMs: now,
              today: storeDayOf(now),
            };
            if (body.action === 'close') await closeMonth(db, { ...args, tenantId });
            else await reopenMonth(db, { ...args, reason: body.reason ?? '' });
            await appendAudit(db, tenantId, {
              actorUserId: scope.userId,
              action: body.action === 'close' ? 'month.closed' : 'month.reopened',
              entityType: 'report_month',
              entityId: null,
              after: {
                month: body.month,
                ...(body.reason === undefined ? {} : { reason: body.reason }),
              },
              at: now,
            });
            return c.json({ month: body.month, closed: body.action === 'close' });
          }),
        ),
      )
      // Pajak (reports/tax.ts): an owner who keeps every store's books turns tax on with how the
      // business is taxed, changes it, or turns it off, with the approval PIN on a shared device;
      // each change is kept in the audit, and closed months keep the tax they were closed with.
      .put('/reports/tax', zJson(TaxSettingsReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const tenantId = tenantIdFromContext(c);
            const scope = await askingScope(c, db, PLATFORM_PERMISSION.viewOverview);
            const stores = (await db.selectFrom('stores').select('id').execute()).map(
              (store) => store.id,
            );
            if (!(await keepsAllBooks(scope.readable, stores))) {
              throw new ApiError('PERMISSION_DENIED');
            }
            // How the business is taxed is the owner's decision: proven on a shared device as
            // closing a month is.
            requireDecisionProof(scope.actor, MONEY_PERMISSION.recordAccountMoney);
            const { settings } = c.req.valid('json');
            const now = deps.now();
            const before = await taxSettings(db);
            await saveTaxSettings(db, { tenantId, settings, userId: scope.userId, nowMs: now });
            await appendAudit(db, tenantId, {
              actorUserId: scope.userId,
              action: 'tax.changed',
              entityType: 'tax_settings',
              entityId: null,
              before,
              after: await taxSettings(db),
              at: now,
            });
            return c.json({ settings: await taxSettings(db) });
          }),
        ),
      )
      // Perkiraan uang (reports/ahead.ts): the money at the end of each of the next 30 days and what
      // to do about it, in one store or every store whose books the person keeps; owners only.
      .post('/ahead', zJson(AheadReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const tenantId = tenantIdFromContext(c);
            const scope = await askingScope(c, db, PLATFORM_PERMISSION.viewOverview);
            const { storeId } = c.req.valid('json');
            const readable = await aheadStores(scope.readable);
            const storeIds = storeId === undefined ? readable : [storeId];
            if (storeIds.length === 0 || !storeIds.every((id) => readable.includes(id))) {
              throw new ApiError('PERMISSION_DENIED');
            }
            const every = await db
              .selectFrom('stores')
              .select(['id', 'name'])
              .orderBy('name')
              .execute();
            const { body } = await countAhead(db, {
              tenantId,
              storeIds,
              now: deps.now(),
              whole: every.every((store) => storeIds.includes(store.id)),
            });
            return c.json({
              ...body,
              stores: every.filter((store) => readable.includes(store.id)),
              deviceStoreId: requireDevice(c).storeId,
              canChange: every.every((store) => readable.includes(store.id)),
            } satisfies AheadRes);
          }),
        ),
      )
      // The same with money about to go out: the warning on the form it is spent from.
      .post('/ahead/spend', zJson(AheadSpendReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const storeIds = await aheadStores(scope.readable);
            if (storeIds.length === 0) throw new ApiError('PERMISSION_DENIED');
            const every = await db.selectFrom('stores').select('id').execute();
            return c.json(
              await spendAhead(
                db,
                {
                  tenantId: tenantIdFromContext(c),
                  storeIds,
                  now: deps.now(),
                  whole: every.every((store) => storeIds.includes(store.id)),
                },
                c.req.valid('json'),
              ),
            );
          }),
        ),
      )
      // The payday and "Batas aman": the whole business's, set as Pajak is.
      .put('/ahead/settings', zJson(AheadSettings), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const tenantId = tenantIdFromContext(c);
            const scope = await askingScope(c, db, PLATFORM_PERMISSION.viewOverview);
            const readable = await aheadStores(scope.readable);
            const every = await db.selectFrom('stores').select('id').execute();
            if (!every.every((store) => readable.includes(store.id))) {
              throw new ApiError('PERMISSION_DENIED');
            }
            requireDecisionProof(scope.actor, MONEY_PERMISSION.recordAccountMoney);
            const now = deps.now();
            const before = await aheadSettings(db);
            await saveAheadSettings(db, {
              tenantId,
              settings: c.req.valid('json'),
              userId: scope.userId,
              nowMs: now,
            });
            const after = await aheadSettings(db);
            await appendAudit(db, tenantId, {
              actorUserId: scope.userId,
              action: 'ahead.changed',
              entityType: 'ahead_settings',
              entityId: null,
              before,
              after,
              at: now,
            });
            return c.json(after);
          }),
        ),
      )
      // The evening summary's figures (ai/summary.ts): a store day, today by default, each figure
      // beside the store's usual day, counted as the person; no model, no cost.
      .get('/summary', zQuery(SummaryReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const today = storeDayOf(deps.now());
            const day = c.req.valid('query').day ?? today;
            // A day still to come has no figures to set beside anything.
            if (day > today) throw new ApiError('VALIDATION_FAILED');
            return c.json(await summaryFor(db, day, scope));
          }),
        ),
      )
      // The summary as a Tanya AI conversation of the person's (ai/conversations.ts): worded from
      // the counted figures, never by a model, so opening it costs nothing; follow-ups read it.
      .post('/summary/open', zJson(SummaryOpenReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const now = deps.now();
            const today = storeDayOf(now);
            const day = c.req.valid('json').day ?? today;
            if (day > today) throw new ApiError('VALIDATION_FAILED');
            const summary = await summaryFor(db, day, scope);
            const id = await keepSummary(db, {
              tenantId: tenantIdFromContext(c),
              userId: scope.userId,
              summary,
              title: summaryTitle(day),
              answer: summaryAnswer(summary),
              today,
              now,
            });
            const conversation = await readConversation(
              db,
              scope.actor,
              id,
              scope.readable,
              requireDevice(c).storeId,
            );
            if (conversation === null) throw new ApiError('NOT_FOUND');
            return c.json(conversation);
          }),
        ),
      )
      // The person's saved charts, each counted now as them (ai/charts.ts): no model, no cost. A
      // chart whose figure they may no longer read in any of its stores comes back without one.
      .get('/charts', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const today = storeDayOf(deps.now());
            const rows = await db
              .selectFrom('aiCharts')
              .select(['id', 'spec'])
              .where('userId', '=', scope.userId)
              .orderBy('position')
              .orderBy('createdAt')
              .execute();
            const charts: ChartsRes['charts'][number][] = [];
            for (const row of rows) {
              const spec = ChartSpec.safeParse(row.spec);
              // A spec this server no longer understands is left out, never counted wrongly.
              if (!spec.success) continue;
              let result: MeasureRes | null = null;
              try {
                const query = chartQuery(spec.data, today);
                if (await mayCount(query, scope.readable)) {
                  result = await runMeasure(db, query, scope.readable);
                }
              } catch (error) {
                if (!(error instanceof ApiError)) throw error;
              }
              charts.push({ id: row.id, spec: spec.data, result });
            }
            return c.json({ today, charts } satisfies ChartsRes);
          }),
        ),
      )
      // Keeps a chart after the person's others: one they may count now, up to AI_CHARTS_MAX.
      .post('/charts', zJson(SaveChartReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const spec = c.req.valid('json');
            const now = deps.now();
            // Refused here as it would be when opened: a figure they may not read, or a range too long.
            await runMeasure(db, chartQuery(spec, storeDayOf(now)), scope.readable);
            const kept = await db
              .selectFrom('aiCharts')
              .select((eb) => [
                eb.fn.countAll<string>().as('count'),
                eb.fn.max('position').as('last'),
              ])
              .where('userId', '=', scope.userId)
              .executeTakeFirstOrThrow();
            if (Number(kept.count) >= AI_CHARTS_MAX) {
              throw new ApiError('VALIDATION_FAILED', { reason: 'chartsFull', max: AI_CHARTS_MAX });
            }
            const id = uuidv7(now);
            await db
              .insertInto('aiCharts')
              .values({
                tenantId: tenantIdFromContext(c),
                id,
                userId: scope.userId,
                spec: JSON.stringify(spec),
                position: (kept.last ?? -1) + 1,
                createdAt: String(now),
              })
              .execute();
            return c.json({ id }, 201);
          }),
        ),
      )
      // Removes one of the person's own saved charts; another person's is not found.
      .delete('/charts/:id', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            if (!UUID.test(id)) throw new ApiError('NOT_FOUND');
            const removed = await db
              .deleteFrom('aiCharts')
              .where('userId', '=', scope.userId)
              .where('id', '=', id)
              .executeTakeFirst();
            if (Number(removed.numDeletedRows) === 0) throw new ApiError('NOT_FOUND');
            return c.body(null, 204);
          }),
        ),
      )
      // A question asked out loud, written down for the person to check; asked like a typed one.
      .post('/transcribe', zJson(TranscribeReq), (c) =>
        withIdentityErrors(c, async () => {
          const tenantId = tenantIdFromContext(c);
          const storeId = requireDevice(c).storeId;
          if (storeId === null) throw new ApiError('PERMISSION_DENIED');
          const audio = c.req.valid('json');
          const userId = await withTenant(c, async (db) => (await askingScope(c, db)).userId);
          const text = await assistantCall(
            { tenantId, storeId, userId },
            transcribeRequest(audio),
            'voice',
          );
          return c.json({ text } satisfies TranscribeRes, 200);
        }),
      )
      // A question answered (ai/ask.ts): the model looks things up with tools the server runs as the
      // person, then words the answer from what came back.
      .post('/ask', zJson(AskReq), (c) =>
        withIdentityErrors(c, async () => {
          const req = c.req.valid('json');
          // Closing the connection stops a question without an id of its own.
          if (req.askId === undefined) {
            const { signal } = c.req.raw;
            const ask = new RunningAsk(signal, await toAnswer(c, req, signal));
            return streams(c) ? stream(c, ask) : c.json(await ask.answered);
          }
          const key = await askKeyOf(c, req.askId);
          // Asked again under the same id, it is never answered twice.
          const before = await askedBefore(c, key);
          if (before !== null) return before;
          const held = asks.hold(key);
          if (held === 'full') throw new ApiError('RATE_LIMITED');
          // Sent twice at once: the other one answers both.
          if (held === 'running') {
            const other = await askedBefore(c, key);
            if (other === null) throw new ApiError('AI_UNAVAILABLE');
            return other;
          }
          const answer = await toAnswer(c, req, held.signal).catch((error: unknown) => {
            held.letGo();
            throw error;
          });
          const ask = held.start(answer);
          return streams(c) ? stream(c, ask) : c.json(await ask.answered);
        }),
      )
      // A question asked under an id of the device's own, followed again once its connection was
      // lost: as it is answered, or the answer it was kept with.
      .get('/ask/:askId', (c) =>
        withIdentityErrors(c, async () => {
          const known = await askedBefore(c, await askKeyOf(c, c.req.param('askId')));
          if (known === null) throw new ApiError('NOT_FOUND');
          return known;
        }),
      )
      // The person stops it: nothing is kept of it, also when this comes before the question does.
      .delete('/ask/:askId', (c) =>
        withIdentityErrors(c, async () => {
          asks.stop(await askKeyOf(c, c.req.param('askId')));
          return c.body(null, 204);
        }),
      )
      // The person's own conversations with Tanya AI, newest first, or those a search finds (ai/conversations.ts).
      .get('/conversations', zQuery(ConversationsReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            return c.json(await listConversations(db, scope.userId, c.req.valid('query')));
          }),
        ),
      )
      // One conversation opened again: each answer as it was worded, unless the person may no
      // longer read a figure it came from.
      .get('/conversations/:id', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            if (!UUID.test(id)) throw new ApiError('NOT_FOUND');
            const conversation = await readConversation(
              db,
              scope.actor,
              id,
              scope.readable,
              requireDevice(c).storeId,
            );
            if (conversation === null) throw new ApiError('NOT_FOUND');
            await sawReminder(db, scope.userId, id, deps.now());
            return c.json(conversation);
          }),
        ),
      )
      .delete('/conversations/:id', (c) =>
        withIdentityErrors(c, async () => {
          await withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            if (!UUID.test(id) || !(await holdConversation(db, scope.userId, id))) {
              throw new ApiError('NOT_FOUND');
            }
            // The files first: were one to stay, so does the conversation, to be deleted again.
            const kept = [
              ...(await photosIn(db, scope.userId, id)),
              ...(await filesIn(db, scope.userId, id)),
            ];
            await dropAsked(blobStore, tenantIdFromContext(c), kept);
            await deleteConversation(db, scope.userId, id);
          });
          return c.body(null, 204);
        }),
      )
      // A photo sent with a question: only in the person's own conversation (ai/ask-photos.ts).
      .get('/conversations/:id/photos/:photoId', (c) =>
        withIdentityErrors(c, async () => {
          const { id, photoId } = c.req.param();
          await withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const found =
              UUID.test(id) &&
              UUID.test(photoId) &&
              (await ownsPhoto(db, scope.userId, id, photoId));
            if (!found) throw new ApiError('NOT_FOUND');
          });
          const bytes = await askedBytes(blobStore, tenantIdFromContext(c), photoId);
          return c.body(bytes, 200, {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          });
        }),
      )
      // What Tanya AI remembers for the person (ai/memories.ts), newest first.
      .get('/memories', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const keeper = await keeperOf(db, scope.userId);
            const memories = await memoriesOf(db, keeper, deps.now());
            return c.json({
              memories: memories.reverse().map((one) => ({
                id: one.id,
                text: one.text,
                keptAt: one.keptAt,
                forgettable: keeps(keeper, one),
                ...(one.shared ? { shared: true } : {}),
                ...(one.proposed ? { proposed: true } : {}),
                ...(one.fresh ? { fresh: true } : {}),
                ...(one.times === null ? {} : { habitTimes: one.times }),
                ...(one.until === null || one.topic !== null ? {} : { until: one.until }),
              })),
              learns: (await learningOf(db, scope.userId)).learns,
            } satisfies MemoriesRes);
          }),
        ),
      )
      // Whether it learns from the person's own questions at night (ai/learning.ts).
      .put('/memories/learning', zJson(LearningReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const { learns } = c.req.valid('json');
            await switchLearning(db, tenantIdFromContext(c), scope.userId, learns, deps.now());
            return c.body(null, 204);
          }),
        ),
      )
      .post('/memories/seen', zJson(MemoriesSeenReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            await sawMemories(db, scope.userId, c.req.valid('json').ids, deps.now());
            return c.body(null, 204);
          }),
        ),
      )
      // An owner says a fact found in their own questions is for everyone.
      .post('/memories/:id/share', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            if (!UUID.test(id) || !(await shareMemory(db, await keeperOf(db, scope.userId), id))) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      .delete('/memories/:id', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            const keeper = await keeperOf(db, scope.userId);
            if (
              !UUID.test(id) ||
              !(await forgetMemory(db, tenantIdFromContext(c), keeper, id, deps.now()))
            ) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      // What the person asked to be told later (ai/reminders.ts), theirs alone. One starts from the
      // answer that filled it in.
      .get('/reminders', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const reminders = await remindersOf(db, scope.userId);
            return c.json({ reminders } satisfies RemindersRes);
          }),
        ),
      )
      .post('/reminders', zJson(ReminderReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const { storeId } = requireDevice(c);
            if (storeId === null) throw new ApiError('PERMISSION_DENIED');
            await startReminder(db, {
              tenantId: tenantIdFromContext(c),
              userId: scope.userId,
              storeId,
              turnId: c.req.valid('json').turnId,
              now: deps.now(),
            });
            return c.body(null, 204);
          }),
        ),
      )
      .put('/reminders/:id', zJson(ReminderSwitchReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const { userId } = await askingScope(c, db);
            const id = c.req.param('id');
            const { active } = c.req.valid('json');
            if (!UUID.test(id) || !(await switchReminder(db, userId, id, active, deps.now()))) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      .delete('/reminders/:id', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const { userId } = await askingScope(c, db);
            const id = c.req.param('id');
            if (!UUID.test(id) || !(await deleteReminder(db, userId, id))) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      // The person's word on a finding they may see, the night's (ai/look.ts) or the week's (ai/weekly.ts): "Bukan masalah" keeps
      // the same look from being raised again.
      .put('/findings/:id/verdict', zJson(FindingVerdictReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            const { verdict } = c.req.valid('json');
            const now = deps.now();
            const judged =
              UUID.test(id) &&
              ((await judgeFinding(db, { id, reader: scope, verdict, now })) ||
                (await judgeWeekFinding(db, { id, reader: scope.actor, verdict, now })));
            if (!judged) throw new ApiError('NOT_FOUND');
            return c.body(null, 204);
          }),
        ),
      )
      // Whether an answer helped, so the questions it gets wrong can be found.
      .put('/conversations/:id/turns/:turnId/feedback', zJson(TurnFeedbackReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            const turnId = c.req.param('turnId');
            const { helpful } = c.req.valid('json');
            if (
              !UUID.test(id) ||
              !UUID.test(turnId) ||
              !(await rateTurn(db, scope.userId, id, turnId, helpful))
            ) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      // The person no longer wants a draft (`draftIdOf`): its card closes on every device.
      .delete('/conversations/:id/turns/:turnId/draft', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            const turnId = c.req.param('turnId');
            if (
              !UUID.test(id) ||
              !UUID.test(turnId) ||
              (await dropDrafts(db, scope.userId, id, [turnId])) === 0
            ) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      // A buyer's order for the cart: a screenshot is read once and kept like any paper; pasted
      // text is read each time, since nothing names it.
      .post('/read/order', zJson(ReadOrderReq), (c) => {
        const { text, mediaId } = c.req.valid('json');
        return withIdentityErrors(c, () =>
          mediaId !== undefined
            ? readPhoto(c, mediaId, {
                kind: 'order',
                request: (photo) => orderRequest(photo),
                check: (reading) => ({ reading }),
                res: ReadOrderRes,
              })
            : readText(c, text ?? ''),
        );
      })
      .post('/read/receipt', zJson(ReadReceiptReq), (c) => {
        const { mediaId, categories } = c.req.valid('json');
        return withIdentityErrors(c, () =>
          readPhoto(c, mediaId, {
            kind: 'receipt',
            request: (photo) => receiptRequest(photo, categories, storeDayOf(deps.now())),
            check: (reading) => checkReceipt(reading, categories),
            res: ReadReceiptRes,
          }),
        );
      })
  );
}
