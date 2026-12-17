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
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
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
  type AskStep,
  type AiDraft,
  type AskRes,
  type ConversationsRes,
  TurnFeedbackReq,
  FindingVerdictReq,
  TranscribeReq,
  type TranscribeRes,
  MeasureReq,
  SummaryReq,
  SummaryOpenReq,
  type SummaryRes,
  OverviewReq,
  MonthCloseReq,
  TaxSettingsReq,
  ReportReq,
  StockElsewhereReq,
  type OverviewRes,
  type MeasureRes,
  ReadOrderReq,
  ReadOrderRes,
  ReadReceiptReq,
  ReadReceiptRes,
  ReadNotaReq,
  ReadNotaRes,
  type AiLimitScope,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';

import { requireDevice } from '../auth/principal.js';
import { AiBudgetError, limitKey, loadLimits, monthOf, monthSpend } from '../ai/budget.js';
import {
  answerRequest,
  answerSoFar,
  planRequest,
  plannedCost,
  plannedQueries,
  storeDay,
} from '../ai/ask.js';
import { costCategories, runMeasure } from '../ai/catalog.js';
import { activeSuppliers, plannedOrder } from '../ai/order-draft.js';
import { plannedMessage, type PlannedMessage } from '../ai/message-draft.js';
import { chartQuery } from '../ai/charts.js';
import { overviewCards } from '../ai/overview.js';
import { closeMonth, reopenMonth, runReport } from '../reports/reports.js';
import { keepsAllBooks, saveTaxSettings, taxSettings } from '../reports/tax.js';
import {
  conversationHistory,
  deleteConversation,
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
import { checkReceipt, receiptRequest } from '../ai/receipt.js';
import { judgeFinding, visibleFindings } from '../ai/look.js';
import { daySummary, summaryAnswer, summaryTitle } from '../ai/summary.js';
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
import { personalDeviceReadSet } from '../sync/read-set.js';
import { mediaBlobStore } from '../media/config.js';
import { appendAudit } from '../identity/audit.js';
import { withIdentityErrors } from '../identity/errors.js';
import { PERM } from '../identity/permissions.js';
import { zJson, zQuery } from '../middleware/validator-hook.js';
import { stockElsewhere } from '../stock/elsewhere.js';
import { createWithTenant, tenantIdFromContext } from '../tenant.js';
import { uuidv7 } from '../uuidv7.js';

const toRp = (milli: number): number => Math.ceil(milli / 1000);

/** What the assistant says over a drafted piece of work, by where it is saved. */
const DRAFT_ANSWER: Readonly<Record<AiDraft['kind'], string>> = {
  'money.cost': 'Sudah saya siapkan. Periksa, lalu simpan di Kas.',
  'purchasing.order': 'Sudah saya siapkan. Periksa jumlahnya, lalu tekan Pesan.',
  'repair.message': 'Sudah saya tulis. Periksa, lalu kirim lewat WhatsApp.',
};

/** What the assistant says when a customer message could not be drafted, by why. */
function undraftedMessage(planned: Exclude<PlannedMessage, { kind: 'draft' }>): string {
  if (planned.kind === 'notFound') {
    return 'Servisan itu tidak saya temukan di toko ini. Sebutkan nomor servisannya.';
  }
  if (planned.kind === 'several') {
    return 'Ada lebih dari satu servisan yang cocok. Sebutkan nomor servisannya.';
  }
  return `Nomor HP pelanggan servisan ${planned.ticketNumber} tidak bisa menerima WhatsApp. Perbaiki dulu nomornya di servisan itu.`;
}

/** The photo types a model is sent; the media upload already checked the bytes are what they say. */
/** What a kept reading is of; the `ai_reads.kind` check holds the same list. */
type AiReadKind = 'nota' | 'countSheet' | 'receipt' | 'order' | 'priceList';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const READABLE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function createAiRouter(deps: ServerDeps) {
  const withTenant = createWithTenant(deps.forTenant);
  const blobStore: BlobStore = mediaBlobStore();

  /**
   * The stores the acting person may ask AI about, and a reader of the stores where they may also
   * read what a measure counts (ai/catalog.ts). Refused when they may ask about none.
   */
  async function askingScope(c: Context<AppEnv>, db: TenantDb) {
    return scopeOf(c, db, PLATFORM_PERMISSION.aiAsk);
  }

  /** The stores where the person holds `gate`, and what they may read in each of them. */
  async function scopeOf(c: Context<AppEnv>, db: TenantDb, gate: string) {
    const tenantId = tenantIdFromContext(c);
    const acting = await resolveActingUser(c, db, deps.now());
    const asking = await storesGranting(db, {
      userId: acting.userId,
      tenantId,
      permissionId: gate,
    });
    if (asking.storeIds.length === 0) throw new ApiError('PERMISSION_DENIED');
    const readable = async (permissionId: string) =>
      (await storesGranting(db, { userId: acting.userId, tenantId, permissionId })).storeIds.filter(
        (id) => asking.storeIds.includes(id),
      );
    return {
      userId: acting.userId,
      storeIds: asking.storeIds,
      readable,
      actor: { userId: acting.userId, tenantId, provesDecisions: acting.provesDecisions },
    };
  }

  /** A store day's summary as the person may read it: the counted figures and the AI's findings. */
  async function summaryFor(
    db: TenantDb,
    day: string,
    scope: Awaited<ReturnType<typeof askingScope>>,
  ): Promise<SummaryRes> {
    const summary = await daySummary(db, day, scope.readable, deps.now());
    const findings = await visibleFindings(db, day, scope);
    return findings.length === 0 ? summary : { ...summary, findings };
  }

  /** One model call for the assistant (or a pasted order), its failures as the API says them. */
  async function assistantCall<T>(
    caller: { tenantId: string; storeId: string; userId: string },
    request: AiRequest<T>,
    feature: 'assistant' | 'voice' | 'scan' = 'assistant',
    options?: AiRunOptions,
  ): Promise<T> {
    const ai = deps.ai;
    if (ai === undefined) throw new ApiError('AI_UNAVAILABLE');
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

    const ai = deps.ai;
    if (ai === undefined) throw new ApiError('AI_UNAVAILABLE');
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
    return c.json(reader.res.parse(body));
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
          if (ai === undefined) throw new ApiError('AI_UNAVAILABLE');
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
            const scope = await scopeOf(c, db, PLATFORM_PERMISSION.viewOverview);
            const now = deps.now();
            const today = storeDay(now);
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
      // Laporan (reports/reports.ts): a fixed report for a period beside the one before, counted
      // now as the person, in the stores where they may open Beranda; each column read only where
      // they hold its own permission.
      .post('/reports', zJson(ReportReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await scopeOf(c, db, PLATFORM_PERMISSION.viewOverview);
            const now = deps.now();
            return c.json(
              await runReport(
                db,
                c.req.valid('json'),
                scope.storeIds,
                scope.readable,
                now,
                storeDay(now),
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
            await scopeOf(c, db, INVENTORY_PERMISSION.read);
            return c.json(await stockElsewhere(db, c.req.valid('json').itemIds));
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
            const scope = await scopeOf(c, db, PLATFORM_PERMISSION.viewOverview);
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
              today: storeDay(now),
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
            const scope = await scopeOf(c, db, PLATFORM_PERMISSION.viewOverview);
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
      // The evening summary's figures (ai/summary.ts): a store day, today by default, each figure
      // beside the store's usual day, counted as the person; no model, no cost.
      .get('/summary', zQuery(SummaryReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const today = storeDay(deps.now());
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
            const today = storeDay(now);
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
            const conversation = await readConversation(db, scope.userId, id, scope.readable);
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
            const today = storeDay(deps.now());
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
                result = await runMeasure(db, chartQuery(spec.data, today), scope.readable);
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
            await runMeasure(db, chartQuery(spec, storeDay(now)), scope.readable);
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
      // An owner's question, answered from the catalog only (ai/ask.ts): the model plans which
      // measures to ask, the server counts them as the person, the model words the answer.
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
      .post('/ask', zJson(AskReq), (c) =>
        withIdentityErrors(c, async () => {
          const tenantId = tenantIdFromContext(c);
          const storeId = requireDevice(c).storeId;
          if (storeId === null) throw new ApiError('PERMISSION_DENIED');
          const { question, conversationId } = c.req.valid('json');
          const scope = await withTenant(c, async (db) => {
            const found = await askingScope(c, db);
            const stores = await db
              .selectFrom('stores')
              .select(['id', 'name'])
              .where('id', 'in', [...found.storeIds])
              .orderBy('name')
              .execute();
            // A follow-up reads its conversation's earlier questions; another person's is not found.
            const history =
              conversationId === undefined
                ? []
                : await conversationHistory(db, found.userId, conversationId, found.readable);
            if (history === null) throw new ApiError('NOT_FOUND');
            // A store cost is drafted only for someone who may take money out of this store's
            // drawer; the Kas form judges the rest when they save it.
            const movesCash = (await found.readable(MONEY_PERMISSION.moveCash)).includes(storeId);
            const categories = movesCash ? await costCategories(db) : null;
            // An order is drafted only for someone who may order parts in this store.
            const buys = (await found.readable(PURCHASING_PERMISSION.buy)).includes(storeId);
            const suppliers = buys ? await activeSuppliers(db) : null;
            // A customer message is drafted only for someone who talks to this store's customers.
            const messages = (await found.readable(REPAIR_PERMISSION.intake)).includes(storeId);
            return { userId: found.userId, stores, history, categories, suppliers, messages };
          });
          const caller = { tenantId, storeId, userId: scope.userId };
          const context = {
            today: storeDay(deps.now()),
            stores: scope.stores,
            costCategories: scope.categories,
            suppliers: scope.suppliers,
            messagesCustomers: scope.messages,
          };

          /** The question answered and kept, telling `follow` what it is doing as it goes. */
          const answer = async (follow: {
            readonly step: (step: AskStep) => void;
            readonly text: (soFar: string) => void;
            readonly signal?: AbortSignal;
          }): Promise<AskRes> => {
            const calling = follow.signal === undefined ? {} : { signal: follow.signal };
            follow.step({ kind: 'planning' });
            const plan = await assistantCall(
              caller,
              planRequest(question, context, scope.history),
              'assistant',
              calling,
            );
            const cost = plannedCost(plan, scope.categories);
            const order =
              cost === null
                ? await withTenant(c, (db) => plannedOrder(db, plan, scope.suppliers))
                : null;
            const message =
              cost === null && order === null
                ? await withTenant(c, (db) => plannedMessage(db, plan, storeId, scope.messages))
                : null;
            const draft: AiDraft | null =
              cost ?? order ?? (message?.kind === 'draft' ? message.draft : null);
            const drafts: AiDraft[] = draft === null ? [] : [draft];
            // A drafted piece of work is only filled in: nothing is counted for it.
            const queries = draft === null && message === null ? plannedQueries(plan) : [];
            if (queries.length > 0) {
              follow.step({ kind: 'counting', measures: queries.map((query) => query.measure) });
            }
            // Each query counted as the person; one they may not ask is left out, not answered.
            const results = await withTenant(c, async (db) => {
              const found = await askingScope(c, db);
              const out: MeasureRes[] = [];
              for (const query of queries) {
                try {
                  out.push(await runMeasure(db, query, found.readable));
                } catch (error) {
                  if (!(error instanceof ApiError)) throw error;
                }
              }
              return out;
            });
            // A question that reads two ways is asked back, its choices to tap; one no figure
            // answers says what cannot be told yet.
            let worded: { answer: string | null; followUps: readonly string[] };
            if (draft !== null) worded = { answer: DRAFT_ANSWER[draft.kind], followUps: [] };
            else if (message !== null && message.kind !== 'draft') {
              worded = { answer: undraftedMessage(message), followUps: [] };
            } else if (results.length > 0) {
              follow.step({ kind: 'writing' });
              worded = await assistantCall(
                caller,
                answerRequest(question, results, context, scope.history),
                'assistant',
                { ...calling, onText: (soFar) => follow.text(answerSoFar(soFar)) },
              );
            } else if (plan.clarify !== null && queries.length === 0) {
              worded = { answer: plan.clarify.question, followUps: plan.clarify.choices };
            } else worded = { answer: plan.cannot, followUps: [] };
            const kept = await withTenant(c, (db) =>
              keepTurn(db, {
                tenantId,
                userId: scope.userId,
                conversationId,
                question,
                answer: worded.answer,
                queries,
                results,
                followUps: worded.followUps,
                drafts,
                today: context.today,
                now: deps.now(),
              }),
            );
            return {
              answer: worded.answer,
              results,
              today: context.today,
              conversationId: kept.conversationId,
              turnId: kept.turnId,
              followUps: [...worded.followUps],
              ...(drafts.length === 0 ? {} : { drafts }),
            } satisfies AskRes;
          };

          if (!(c.req.header('Accept') ?? '').includes('text/event-stream')) {
            return c.json(await answer({ step: () => undefined, text: () => undefined }));
          }
          // Streamed (AskEvent): what it is doing, the answer as it is written, then the whole of it.
          // Closing the connection stops the model call; nothing is kept for a stopped question.
          return streamSSE(c, async (stream) => {
            const send = (event: AskEvent) => stream.writeSSE({ data: JSON.stringify(event) });
            let writing: Promise<void> = Promise.resolve();
            let lastText = '';
            try {
              const res = await answer({
                step: (step) => {
                  writing = writing.then(() => send({ type: 'step', step }));
                },
                text: (text) => {
                  if (text === lastText) return;
                  lastText = text;
                  writing = writing.then(() => send({ type: 'text', text }));
                },
                signal: c.req.raw.signal,
              });
              await writing;
              await send({ type: 'done', res });
            } catch (error) {
              if (error instanceof AiAbortedError || c.req.raw.signal.aborted) return;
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
            }
          });
        }),
      )
      // The person's own conversations with Tanya AI, newest first (ai/conversations.ts).
      .get('/conversations', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            return c.json({
              conversations: await listConversations(db, scope.userId),
            } satisfies ConversationsRes);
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
            const conversation = await readConversation(db, scope.userId, id, scope.readable);
            if (conversation === null) throw new ApiError('NOT_FOUND');
            return c.json(conversation);
          }),
        ),
      )
      .delete('/conversations/:id', (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            if (!UUID.test(id) || !(await deleteConversation(db, scope.userId, id))) {
              throw new ApiError('NOT_FOUND');
            }
            return c.body(null, 204);
          }),
        ),
      )
      // The person's word on a nightly AI finding they may see (ai/look.ts): "Bukan masalah" keeps
      // the same look from being raised again.
      .put('/findings/:id/verdict', zJson(FindingVerdictReq), (c) =>
        withIdentityErrors(c, () =>
          withTenant(c, async (db) => {
            const scope = await askingScope(c, db);
            const id = c.req.param('id');
            const { verdict } = c.req.valid('json');
            if (
              !UUID.test(id) ||
              !(await judgeFinding(db, { id, reader: scope, verdict, now: deps.now() }))
            ) {
              throw new ApiError('NOT_FOUND');
            }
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
            request: (photo) => receiptRequest(photo, categories),
            check: (reading) => checkReceipt(reading, categories),
            res: ReadReceiptRes,
          }),
        );
      })
  );
}
