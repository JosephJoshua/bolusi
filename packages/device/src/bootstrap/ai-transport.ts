// The fetch adapter for AI reading paper (apps/server/src/routes/ai.ts): asking the server to read a
// supplier's nota photo kept on an order, a photo of a filled opname count sheet, or a store cost's
// receipt, made as the person signed in (`X-Acting-User`) on this device's bearer, the same shape as `pay-transport.ts`. The server holds the photo, the budget and
// the reading; this only turns its answers into the closed outcomes the screens explain.
//
// No queue: the photo itself uploads through the media queue when the device is online. Until the
// server has it, or while there is no connection, the answer is `notYet` and the screen asks again.
import type { NotaReadOutcome, OftenFaultyOutcome } from '@bolusi/modules/purchasing';
import type { CountSheetReadOutcome, StockElsewhereOutcome } from '@bolusi/modules/inventory';
import type {
  ReceiptReadOutcome,
  SpendCheck,
  LateDevicesRead,
  StatementServerRead,
} from '@bolusi/modules/money';
import type { HandoverPhotoAnswer, PriceListReadOutcome } from '@bolusi/modules/repair';
import type { KtpReadOutcome, OrderReader } from '@bolusi/modules/sales';
import type { AskFailure, AssistantFailure, TranscribeOutcome } from '../models/assistant/model.js';

export type { TranscribeOutcome };
import { StaffAdminError } from '@bolusi/core';
import type { AheadSettings, App, MonthCloseReq, ReportReq, TaxSettings } from '@bolusi/schemas';
import {
  AheadRes,
  AheadSpendRes,
  AiUsageRes,
  ASK_FILE_TROUBLES,
  type AskFile,
  type AskFileTrouble,
  type AskPhoto,
  AskEvent,
  AskRes,
  type AskStep,
  ChartsRes,
  CheckHandoverPhotoRes,
  OverviewRecordsRes,
  OverviewRes,
  ReportRes,
  OftenFaultyRes,
  StatementElsewhereRes,
  LateDevicesRes,
  StockElsewhereRes,
  type OverviewRecordsReq,
  type OverviewReq,
  ConversationRes,
  type ConversationsReq,
  ConversationsRes,
  MemoriesRes,
  RemindersRes,
  PERSON_SESSION_HEADER,
  ReadCountSheetRes,
  ReadKtpRes,
  ReadPriceListRes,
  ReadNotaRes,
  ReadOrderRes,
  ReadReceiptRes,
  readKnown,
  SummaryRes,
  TranscribeRes,
  type AiFindingVerdict,
  type AiVoiceMimeType,
  type LearningReq,
  type MemoriesSeenReq,
  type ReminderReq,
  type ReminderSwitchReq,
  type ChartSpec,
  type PutAiLimitReq,
  type ReadKtpReq,
  type ReceiptCategoryChoice,
} from '@bolusi/schemas';
import { decisionRefusal } from './decision-refusal.js';
import { fetchWhole } from './transport.js';

export interface AiTransportConfig {
  /** Base URL of the server, no trailing slash. */
  readonly baseUrl: string;
  /** The `bdt_` device token, read at call time, never cached. */
  readonly deviceToken: () => Promise<string | null>;
  /** The signed-in person's session, opened after the server checked their PIN; null when none. */
  readonly personSession?: (actingUserId: string) => Promise<string | null>;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
}

/** A reading of a photo: the server can only read one it has, and the photo may still be here. */
export interface AiPhotoTransportConfig extends AiTransportConfig {
  /** `MediaClient.sendForReading`: puts the photo at the head of the upload queue. */
  readonly sendPhoto: (mediaId: string) => Promise<void>;
}

/**
 * Reading a photo is one model call; one that has not answered by then is asked again, and the
 * server returns the kept reading without paying twice.
 */
export const AI_READ_TIMEOUT_MS = 60_000;

/** What asking the server to read a buyer's order came to. */
type OrderReadOutcome = Awaited<ReturnType<OrderReader>>;

/** What asking the server to read a photo of paper came to, for either kind of paper. */
type PaperReadOutcome<R> =
  | { readonly kind: 'read'; readonly result: R }
  | Exclude<NotaReadOutcome, { readonly kind: 'read' }>;

/** The nota reader for one signed-in person; a switch of user binds a new one. */
export function createFetchNotaReader(
  config: AiPhotoTransportConfig,
): (actingUserId: string) => (mediaId: string) => Promise<NotaReadOutcome> {
  return paperReader(config, '/v1/ai/read/nota', ReadNotaRes);
}

/** The price-list reader for one signed-in person, the same as the nota's. */
export function createFetchPriceListReader(
  config: AiPhotoTransportConfig,
): (actingUserId: string) => (mediaId: string) => Promise<PriceListReadOutcome> {
  return paperReader(config, '/v1/ai/read/price-list', ReadPriceListRes);
}

/**
 * The handover photo check for one signed-in person: the answer when the server gave one,
 * `notYet` while the photo has not reached it, null when there is nothing to say.
 */
export function createFetchHandoverPhotoCheck(
  config: AiPhotoTransportConfig,
): (actingUserId: string) => (ticketId: string, mediaId: string) => Promise<HandoverPhotoAnswer> {
  const read = photoReader(config, '/v1/ai/check/handover-photo', CheckHandoverPhotoRes);
  return (actingUserId) => async (ticketId, mediaId) => {
    const outcome = await read(actingUserId)({ ticketId, mediaId });
    if (outcome.kind === 'read') return outcome.result.verdict;
    return outcome.kind === 'notYet' ? 'notYet' : null;
  };
}

/** The count-sheet reader for one signed-in person, the same as the nota's. */
export function createFetchCountSheetReader(
  config: AiPhotoTransportConfig,
): (actingUserId: string) => (mediaId: string) => Promise<CountSheetReadOutcome> {
  return paperReader(config, '/v1/ai/read/count-sheet', ReadCountSheetRes);
}

/** The receipt reader for one signed-in person, sent the categories it may suggest. */
export function createFetchReceiptReader(
  config: AiPhotoTransportConfig,
): (
  actingUserId: string,
) => (
  mediaId: string,
  categories: readonly ReceiptCategoryChoice[],
) => Promise<ReceiptReadOutcome> {
  const read = paperReader(config, '/v1/ai/read/receipt', ReadReceiptRes);
  return (actingUserId) => (mediaId, categories) => read(actingUserId)(mediaId, { categories });
}

/**
 * "Isi dari pesan": a buyer's order read for the cart, pasted text or a chat screenshot, for one
 * signed-in person. A screenshot the server does not have yet is `notYet`, as a nota's photo is.
 */
export function createFetchOrderReader(
  config: AiPhotoTransportConfig,
): (
  actingUserId: string,
) => (
  order: { readonly text: string } | { readonly mediaId: string },
) => Promise<OrderReadOutcome> {
  const read = photoReader(config, '/v1/ai/read/order', ReadOrderRes);
  return (actingUserId) => (order) => read(actingUserId)({ ...order });
}

/** A KTP's picture as the server takes it: a JPEG of at most `KTP_IMAGE_MAX_BYTES`, in base64. */
export type KtpImage = Pick<ReadKtpReq, 'mimeType' | 'image'>;

/** The server reading a KTP for a device that cannot read text itself, for one signed-in person. */
export function createFetchKtpReader(
  config: AiTransportConfig,
): (actingUserId: string) => (picture: KtpImage) => Promise<KtpReadOutcome> {
  const read = aiReader(config, '/v1/ai/read/ktp', ReadKtpRes);
  return (actingUserId) => async (picture) => {
    const outcome = await read(actingUserId)({ ...picture });
    if (outcome.kind === 'read') {
      const { nik, name } = outcome.result;
      return nik === null && name === null ? { kind: 'unread' } : outcome;
    }
    return { kind: outcome.kind === 'notYet' ? 'offline' : 'unavailable' };
  };
}

function paperReader<R>(
  config: AiPhotoTransportConfig,
  path: string,
  schema: { safeParse(value: unknown): { success: true; data: R } | { success: false } },
): (
  actingUserId: string,
) => (mediaId: string, extra?: Readonly<Record<string, unknown>>) => Promise<PaperReadOutcome<R>> {
  const read = photoReader(config, path, schema);
  return (actingUserId) =>
    (mediaId, extra = {}) =>
      read(actingUserId)({ ...extra, mediaId });
}

/** `aiReader` for a body that names a photo: the photo is sent up first, each time it is asked. */
function photoReader<R>(
  config: AiPhotoTransportConfig,
  path: string,
  schema: { safeParse(value: unknown): { success: true; data: R } | { success: false } },
): ReturnType<typeof aiReader<R>> {
  const read = aiReader(config, path, schema);
  return (actingUserId) => async (body) => {
    const mediaId = body['mediaId'];
    // A queue that cannot be marked now is marked the next time the form asks.
    if (typeof mediaId === 'string') await config.sendPhoto(mediaId).catch(() => undefined);
    return read(actingUserId)(body);
  };
}

/** One reading asked of the server as the person, its failures as the screens explain them. */
function aiReader<R>(
  config: AiTransportConfig,
  path: string,
  schema: { safeParse(value: unknown): { success: true; data: R } | { success: false } },
): (
  actingUserId: string,
) => (body: Readonly<Record<string, unknown>>) => Promise<PaperReadOutcome<R>> {
  const doFetch = config.fetchImpl ?? fetch;
  return (actingUserId) => async (body) => {
    const token = await config.deviceToken();
    if (token === null) return { kind: 'denied' };
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    let response: Response;
    try {
      response = await fetchWhole(
        doFetch,
        `${config.baseUrl}${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
          },
          body: JSON.stringify(body),
        },
        AI_READ_TIMEOUT_MS,
      );
    } catch {
      // No answer came back: no connection, a dropped socket, or no answer in time.
      return { kind: 'notYet' };
    }
    if (response.ok) {
      const parsed = schema.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'read', result: parsed.data } : { kind: 'unavailable' };
    }
    return outcomeOf(response);
  };
}

async function outcomeOf(
  response: Response,
): Promise<Exclude<NotaReadOutcome, { readonly kind: 'read' }>> {
  const json = (await response.json().catch(() => null)) as {
    readonly error?: { readonly code?: unknown };
  } | null;
  if (json?.error?.code === 'AI_BUDGET_USED') return { kind: 'budget' };
  if (response.status === 401 || response.status === 403) return { kind: 'denied' };
  // The server does not have the photo yet: its upload is still on the device.
  if (response.status === 404) return { kind: 'notYet' };
  // A gateway with no route to the server is the same as no connection.
  if (response.status === 502 || response.status === 504) return { kind: 'notYet' };
  return { kind: 'unavailable' };
}

/** The same for Tanya AI, which says apart that no AI is set up at all. */
async function askOutcomeOf(response: Response): Promise<{ readonly kind: AssistantFailure }> {
  const json = (await response
    .clone()
    .json()
    .catch(() => null)) as {
    readonly error?: { readonly details?: { readonly off?: unknown } };
  } | null;
  if (json?.error?.details?.off === true) return { kind: 'off' };
  const outcome = await outcomeOf(response);
  return outcome.kind === 'notYet' ? { kind: 'offline' } : outcome;
}

/** "Batas biaya AI": this month's spending and the limit, read and set as the signed-in owner. */
export interface AiLimitsPort {
  /** REJECTS with a `StaffAdminError`. */
  usage(input: { readonly actingUserId: string }): Promise<AiUsageRes>;
  /** Resolves once the server took it; REJECTS with a `StaffAdminError`. */
  setLimit(input: { readonly actingUserId: string } & PutAiLimitReq): Promise<void>;
}

export function createFetchAiLimits(config: AiTransportConfig): AiLimitsPort {
  const doFetch = config.fetchImpl ?? fetch;
  const call = async (actingUserId: string, init: RequestInit, path: string): Promise<unknown> => {
    const token = await config.deviceToken();
    if (token === null) throw new StaffAdminError('denied');
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    let response: Response;
    try {
      response = await fetchWhole(
        doFetch,
        `${config.baseUrl}${path}`,
        {
          ...init,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
          },
        },
        AI_READ_TIMEOUT_MS,
      );
    } catch {
      throw new StaffAdminError('offline');
    }
    if (response.ok) return response.json().catch(() => null);
    const decision = await decisionRefusal(response);
    if (decision !== null) throw decision;
    if (response.status === 401 || response.status === 403) throw new StaffAdminError('denied');
    if (response.status === 429) throw new StaffAdminError('rateLimited');
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new StaffAdminError('offline');
    }
    throw new StaffAdminError('unexpected');
  };
  return {
    usage: async ({ actingUserId }) => {
      const parsed = AiUsageRes.safeParse(
        await call(actingUserId, { method: 'GET' }, '/v1/ai/usage'),
      );
      if (!parsed.success) throw new StaffAdminError('unexpected');
      return parsed.data;
    },
    setLimit: async ({ actingUserId, monthlyRp }) => {
      const change: PutAiLimitReq = { monthlyRp };
      await call(actingUserId, { method: 'PUT', body: JSON.stringify(change) }, '/v1/ai/limits');
    },
  };
}

/** An answer is two model calls and a count; one that has not come by then is not waited for. */
export const AI_ASK_TIMEOUT_MS = 90_000;

/** What asking "Tanya AI" a question came to. */
export type AskOutcome =
  { readonly kind: 'answered'; readonly res: AskRes } | { readonly kind: AskFailure };

/** How a question being answered is followed: what it is doing now, and its answer as it is written. */
export interface AskFollow {
  /**
   * The question's own id: its answer is kept under it, so it is found again after the connection was
   * lost, and asked again under the same id it is never answered twice.
   */
  readonly askId?: string;
  /** The photos sent with the question, made small on this device. */
  readonly photos?: readonly AskPhoto[];
  /** The PDF, Excel and CSV files sent with it, whole. */
  readonly files?: readonly AskFile[];
  /** The question was offered and tapped, not written: nothing is learned from it. */
  readonly offered?: boolean;
  /** Aborted when the person stops waiting: the server stops the answer too. */
  readonly signal?: AbortSignal;
  readonly onStep?: (step: AskStep) => void;
  /** The answer's text so far; '' when it starts over. */
  readonly onText?: (soFar: string) => void;
}

/** What goes with a question besides its words: plain data, so it can be handed to another process. */
export type AskSent = Omit<AskFollow, 'signal' | 'onStep' | 'onText'>;

/** What `follow` sends with the question, without what only listens to the answer. */
export function askSent(follow: AskFollow = {}): AskSent {
  const sent = { ...follow };
  delete sent.signal;
  delete sent.onStep;
  delete sent.onText;
  return sent;
}

/** "Tanya AI": a question answered from the business's figures, asked as the signed-in person. */
export type AssistantPort = (
  input: {
    readonly actingUserId: string;
    readonly app: App;
    readonly question: string;
    /** The conversation it follows on from; absent, it starts one. */
    readonly conversationId?: string;
  },
  follow?: AskFollow,
) => Promise<AskOutcome>;

/**
 * The events of a streamed answer (AskEvent), one per `data:` line, as they arrive. A fetch that
 * cannot hand over a body as it comes (a runtime without streams) yields them all at the end, so the
 * answer still lands, only not word by word.
 */
async function* askEvents(response: Response): AsyncGenerator<AskEvent> {
  const parse = (line: string): AskEvent | null => {
    if (!line.startsWith('data:')) return null;
    let json: unknown;
    try {
      json = JSON.parse(line.slice(5).trim());
    } catch {
      return null;
    }
    const parsed = readKnown(AskEvent, json);
    return parsed.success ? parsed.data : null;
  };
  const reader = response.body?.getReader();
  if (reader === undefined) {
    for (const line of (await response.text()).split('\n')) {
      const event = parse(line.replace(/\r$/, ''));
      if (event !== null) yield event;
    }
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const chunk = await reader.read();
    buffer += chunk.value === undefined ? '' : decoder.decode(chunk.value, { stream: !chunk.done });
    let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const event = parse(buffer.slice(0, end).replace(/\r$/, ''));
      buffer = buffer.slice(end + 1);
      if (event !== null) yield event;
    }
    if (chunk.done) return;
  }
}

/** A failure the server named, as the person is told it. */
function askFailure({ code, details }: Extract<AskEvent, { type: 'error' }>['error']): AskOutcome {
  if (details?.['off'] === true) return { kind: 'off' };
  switch (code) {
    case 'AI_BUDGET_USED':
      return { kind: 'budget' };
    case 'PERMISSION_DENIED':
    case 'UNAUTHENTICATED':
      return { kind: 'denied' };
    default:
      return { kind: 'unavailable' };
  }
}

/** What is wrong with a file sent, when that is why the question was refused. */
async function fileTroubleOf(response: Response): Promise<AskFileTrouble | null> {
  if (response.status === 413) return 'tooLarge';
  const body = (await response.json().catch(() => null)) as {
    error?: { details?: { file?: unknown } };
  } | null;
  return ASK_FILE_TROUBLES.find((one) => one === body?.error?.details?.file) ?? null;
}

/** How much longer an answer may take to start for each photo sent, on a store's slow connection. */
const PHOTO_UPLOAD_MS = 20_000;
/** And for each kilobyte of a file, at a slow 50 KB a second, with the time it takes to read. */
const FILE_UPLOAD_MS_PER_KB = 20;
const FILE_READ_MS = 25_000;

/** How long after losing its connection a question is looked for again on the server, each time. */
const FOLLOW_AGAIN_MS = [0, 2_000, 4_000, 8_000, 15_000, 30_000];
/** And one that may not have reached the server at all: with no connection that is said at once. */
const FIND_AGAIN_MS = [1_000];

/** A gateway or a busy server, not an answer about the question. */
const passes = (status: number): boolean => status === 429 || status >= 500;

export function createFetchAssistant(config: AiTransportConfig): AssistantPort {
  const doFetch = config.fetchImpl ?? fetch;
  return async ({ actingUserId, app, question, conversationId }, follow = {}) => {
    const { askId, signal } = follow;
    const call = async (
      path: string,
      init: { readonly method: string; readonly body?: string; readonly signal?: AbortSignal },
    ): Promise<Response | null> => {
      const token = await config.deviceToken();
      if (token === null) return null;
      const proof = (await config.personSession?.(actingUserId)) ?? null;
      return doFetch(`${config.baseUrl}/v1/ai/ask${path}`, {
        ...init,
        headers: {
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          Accept: 'text/event-stream',
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
      });
    };
    // Waiting ends when the person stops, or when no word has come for this long.
    const waiting = () => {
      const abort = new AbortController();
      const stop = () => abort.abort();
      signal?.addEventListener('abort', stop);
      if (signal?.aborted === true) stop();
      let late = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          late = true;
          stop();
        }, ms);
      };
      return {
        signal: abort.signal,
        wait,
        isLate: () => late,
        end: () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', stop);
        },
      };
    };
    /** What came back, read as it comes; null when the connection was lost before the end. */
    const read = async (
      response: Response,
      { wait }: ReturnType<typeof waiting>,
    ): Promise<AskOutcome | null> => {
      if (!(response.headers.get('Content-Type') ?? '').includes('text/event-stream')) {
        const body: unknown = await response.json().catch(() => null);
        if (body === null && askId !== undefined) return null;
        const parsed = readKnown(AskRes, body);
        return parsed.success ? { kind: 'answered', res: parsed.data } : { kind: 'unavailable' };
      }
      try {
        for await (const event of askEvents(response)) {
          wait(AI_ASK_TIMEOUT_MS);
          switch (event.type) {
            case 'step':
              follow.onStep?.(event.step);
              break;
            case 'text':
              follow.onText?.(event.text);
              break;
            case 'done':
              return { kind: 'answered', res: event.res };
            case 'error':
              return askFailure(event.error);
          }
        }
      } catch {
        // The connection broke while the answer came.
      }
      return null;
    };
    /** Finds the question again once its connection was lost: still answered, or kept by now. */
    const followAgain = async (waits: readonly number[]): Promise<AskOutcome> => {
      if (askId === undefined) return { kind: 'offline' };
      for (let tried = 0; tried < waits.length; tried += 1) {
        await new Promise((resume) => setTimeout(resume, waits[tried]));
        if (signal?.aborted === true) break;
        const again = waiting();
        again.wait(AI_ASK_TIMEOUT_MS);
        try {
          const response = await call(`/${askId}`, { method: 'GET', signal: again.signal });
          if (response === null) return { kind: 'denied' };
          if (passes(response.status)) continue;
          if (!response.ok) return askOutcomeOf(response);
          const outcome = await read(response, again);
          if (outcome !== null) return outcome;
          if (again.isLate()) break;
          tried = 0;
        } catch {
          if (again.isLate()) break;
        } finally {
          again.end();
        }
      }
      return { kind: 'offline' };
    };

    const photos = follow.photos ?? [];
    const files = follow.files ?? [];
    const uploading =
      photos.length * PHOTO_UPLOAD_MS +
      files.reduce(
        (sum, { data }) => sum + FILE_READ_MS + (data.length / 1024) * FILE_UPLOAD_MS_PER_KB,
        0,
      );
    /** Tells the server, which goes on without a connection, until it has heard. */
    const stopThere = async (): Promise<void> => {
      if (askId === undefined) return;
      for (const ms of FOLLOW_AGAIN_MS) {
        await new Promise((resume) => setTimeout(resume, ms));
        const told = await call(`/${askId}`, { method: 'DELETE' }).catch(() => undefined);
        if (told === null || (told !== undefined && !passes(told.status))) return;
      }
    };
    const stopped = () => void stopThere();
    signal?.addEventListener('abort', stopped);
    const first = waiting();
    first.wait(AI_ASK_TIMEOUT_MS + uploading);
    try {
      let response: Response | null;
      try {
        response = await call('', {
          method: 'POST',
          signal: first.signal,
          body: JSON.stringify({
            question,
            ...(askId === undefined ? {} : { askId }),
            app,
            ...(follow.offered === true ? { offered: true } : {}),
            ...(photos.length === 0 ? {} : { photos }),
            ...(files.length === 0 ? {} : { files }),
            ...(conversationId === undefined ? {} : { conversationId }),
          }),
        });
      } catch {
        if (first.isLate() || signal?.aborted === true) return { kind: 'offline' };
        return await followAgain(FIND_AGAIN_MS);
      }
      if (response === null) return { kind: 'denied' };
      if (!response.ok) {
        if (response.status === 413 || response.status === 422) {
          const trouble = await fileTroubleOf(response);
          return { kind: trouble === null ? 'unavailable' : `file.${trouble}` };
        }
        return askOutcomeOf(response);
      }
      const outcome = await read(response, first);
      if (outcome !== null) return outcome;
      return first.isLate() || signal?.aborted === true
        ? { kind: 'offline' }
        : await followAgain(FOLLOW_AGAIN_MS);
    } finally {
      first.end();
      signal?.removeEventListener('abort', stopped);
    }
  };
}

/** Writing a recording down is one model call on at most a minute of speech. */
export const AI_TRANSCRIBE_TIMEOUT_MS = 30_000;

/** A recording of a question asked out loud. */
export interface VoiceRecording {
  readonly mimeType: AiVoiceMimeType;
  readonly base64: string;
}

/** A question asked out loud, written down on the server as the signed-in person; never kept. */
type TranscriberPort = (
  input: { readonly actingUserId: string } & VoiceRecording,
) => Promise<TranscribeOutcome>;

function fetchTranscriber(config: AiTransportConfig): TranscriberPort {
  const doFetch = config.fetchImpl ?? fetch;
  return async ({ actingUserId, mimeType, base64 }) => {
    const token = await config.deviceToken();
    if (token === null) return { kind: 'denied' };
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    let response: Response;
    try {
      response = await fetchWhole(
        doFetch,
        `${config.baseUrl}/v1/ai/transcribe`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
          },
          body: JSON.stringify({ mimeType, audio: base64 }),
        },
        AI_TRANSCRIBE_TIMEOUT_MS,
      );
    } catch {
      return { kind: 'offline' };
    }
    if (response.ok) {
      const parsed = TranscribeRes.safeParse(await response.json().catch(() => null));
      if (!parsed.success) return { kind: 'unavailable' };
      const text = parsed.data.text.trim();
      return text === '' ? { kind: 'unheard' } : { kind: 'written', text };
    }
    return askOutcomeOf(response);
  };
}

/** Why Beranda's charts or a save did not come through, as the screens say it. */
export type ChartsFailure = 'offline' | 'denied' | 'unavailable';

/** What closing or opening a month again came to. */
export type MonthOutcome = 'done' | 'refused' | ChartsFailure;

/** Saved charts on Beranda, kept on the server and counted there each time, as the person. */
export interface ChartsPort {
  list(input: {
    readonly actingUserId: string;
  }): Promise<
    { readonly kind: 'listed'; readonly res: ChartsRes } | { readonly kind: ChartsFailure }
  >;
  save(input: {
    readonly actingUserId: string;
    readonly spec: ChartSpec;
  }): Promise<'saved' | 'full' | ChartsFailure>;
  remove(input: {
    readonly actingUserId: string;
    readonly id: string;
  }): Promise<'removed' | ChartsFailure>;
  /** Beranda's built-in cards for a period, counted now. */
  overview(input: {
    readonly actingUserId: string;
    readonly req: OverviewReq;
  }): Promise<
    { readonly kind: 'listed'; readonly res: OverviewRes } | { readonly kind: ChartsFailure }
  >;
  /** The records behind one figure of a Beranda card, read now. */
  overviewRecords(input: {
    readonly actingUserId: string;
    readonly req: OverviewRecordsReq;
  }): Promise<
    { readonly kind: 'listed'; readonly res: OverviewRecordsRes } | { readonly kind: ChartsFailure }
  >;
  /** A Laporan report for a period, counted now. */
  report(input: {
    readonly actingUserId: string;
    readonly req: ReportReq;
  }): Promise<
    { readonly kind: 'listed'; readonly res: ReportRes } | { readonly kind: ChartsFailure }
  >;
  /**
   * Tutup bulan: closes a month or opens the last closed one again. `refused`: the month cannot be
   * now (the report says why). REJECTS with the approval-PIN refusal when the server wants the
   * person's decision proven on this shared device: the app asks for it and sends it again.
   */
  month(input: {
    readonly actingUserId: string;
    readonly req: MonthCloseReq;
  }): Promise<MonthOutcome>;
  /** Pajak: turns tax on with its settings, changes them, or turns it off (null). */
  tax(input: {
    readonly actingUserId: string;
    readonly settings: TaxSettings | null;
  }): Promise<'saved' | ChartsFailure>;
  /** Perkiraan uang for one store or every one, counted now. */
  ahead(input: {
    readonly actingUserId: string;
    readonly storeId: string | null;
  }): Promise<
    { readonly kind: 'listed'; readonly res: AheadRes } | { readonly kind: ChartsFailure }
  >;
  /** Perkiraan uang's payday and "Batas aman". */
  aheadSettings(input: {
    readonly actingUserId: string;
    readonly settings: AheadSettings;
  }): Promise<'saved' | ChartsFailure>;
  /** A store day's evening summary, counted now, for Beranda's card. */
  summary(input: {
    readonly actingUserId: string;
    readonly day: string;
  }): Promise<
    { readonly kind: 'listed'; readonly res: SummaryRes } | { readonly kind: ChartsFailure }
  >;
}

/**
 * One call to the server's AI routes as the person: a failure the screens explain (offline,
 * denied), or the response to read.
 */
async function personCall(
  config: AiTransportConfig,
  actingUserId: string,
  path: string,
  init: RequestInit,
  /** A decision: the server's call for the approval PIN rejects with its refusal (port.ts). */
  options: { readonly decides?: boolean } = {},
): Promise<Response | ChartsFailure> {
  const doFetch = config.fetchImpl ?? fetch;
  const token = await config.deviceToken();
  if (token === null) return 'denied';
  const proof = (await config.personSession?.(actingUserId)) ?? null;
  let response: Response;
  try {
    response = await fetchWhole(
      doFetch,
      `${config.baseUrl}/v1/ai${path}`,
      {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
      },
      AI_READ_TIMEOUT_MS,
    );
  } catch {
    return 'offline';
  }
  if (response.ok) return response;
  if (options.decides === true) {
    const decision = await decisionRefusal(response);
    if (decision !== null) throw decision;
  }
  if (response.status === 401 || response.status === 403) return 'denied';
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return 'offline';
  }
  return response;
}

/** What spending an amount would do to the forecast, asked as the person; null when it cannot be told. */
export function createFetchSpendCheck(
  config: AiTransportConfig,
): (actingUserId: string) => SpendCheck {
  return (actingUserId) => async (asked) => {
    const response = await personCall(config, actingUserId, '/ahead/spend', {
      method: 'POST',
      body: JSON.stringify(asked),
    });
    if (typeof response === 'string' || !response.ok) return null;
    const parsed = AheadSpendRes.safeParse(await response.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  };
}

/** Stok di toko lain: every store's pieces of some parts, read live as the person. */
export function createFetchStockElsewhere(
  config: AiTransportConfig,
): (actingUserId: string) => (itemIds: readonly string[]) => Promise<StockElsewhereOutcome> {
  return (actingUserId) => async (itemIds) => {
    const response = await personCall(config, actingUserId, '/stock/elsewhere', {
      method: 'POST',
      body: JSON.stringify({ itemIds }),
    });
    if (typeof response === 'string') return { kind: response };
    if (!response.ok) return { kind: response.status === 403 ? 'denied' : 'unavailable' };
    const parsed = StockElsewhereRes.safeParse(await response.json().catch(() => null));
    return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
  };
}

/** What every store using a bank account recorded into it, read live as the person. */
export function createFetchStatementElsewhere(
  config: AiTransportConfig,
): (actingUserId: string) => StatementServerRead {
  return (actingUserId) => async (ask) => {
    const response = await personCall(config, actingUserId, '/statement/elsewhere', {
      method: 'POST',
      body: JSON.stringify(ask),
    });
    if (typeof response === 'string') return { kind: response };
    if (!response.ok) return { kind: 'unavailable' };
    const parsed = StatementElsewhereRes.safeParse(await response.json().catch(() => null));
    return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
  };
}

/** Which other devices of this store may still hold cash sales, read live as the person. */
export function createFetchLateDevices(
  config: AiTransportConfig,
): (actingUserId: string) => LateDevicesRead {
  return (actingUserId) => async () => {
    const response = await personCall(config, actingUserId, '/cash/late-devices', {
      method: 'GET',
    });
    if (response === 'offline') return { kind: 'offline' };
    if (typeof response === 'string' || !response.ok) return { kind: 'unavailable' };
    const parsed = LateDevicesRes.safeParse(await response.json().catch(() => null));
    return parsed.success ? { kind: 'listed', names: parsed.data.names } : { kind: 'unavailable' };
  };
}

/** Sering rusak: the parts and suppliers that keep coming back faulty, read live as the person. */
export function createFetchOftenFaulty(
  config: AiTransportConfig,
): (actingUserId: string) => () => Promise<OftenFaultyOutcome> {
  return (actingUserId) => async () => {
    const response = await personCall(config, actingUserId, '/stock/often-faulty', {
      method: 'GET',
    });
    if (typeof response === 'string') return { kind: response };
    if (!response.ok) return { kind: 'unavailable' };
    const parsed = OftenFaultyRes.safeParse(await response.json().catch(() => null));
    return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
  };
}

export function createFetchCharts(config: AiTransportConfig): ChartsPort {
  const call = (actingUserId: string, init: RequestInit, path: string) =>
    personCall(config, actingUserId, `/charts${path}`, init);
  return {
    list: async ({ actingUserId }) => {
      const response = await call(actingUserId, { method: 'GET' }, '');
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = readKnown(ChartsRes, await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    save: async ({ actingUserId, spec }) => {
      const response = await call(actingUserId, { method: 'POST', body: JSON.stringify(spec) }, '');
      if (typeof response === 'string') return response;
      if (response.ok) return 'saved';
      const json = (await response.json().catch(() => null)) as {
        readonly error?: { readonly details?: { readonly reason?: unknown } };
      } | null;
      return json?.error?.details?.reason === 'chartsFull' ? 'full' : 'unavailable';
    },
    remove: async ({ actingUserId, id }) => {
      const response = await call(actingUserId, { method: 'DELETE' }, `/${encodeURIComponent(id)}`);
      if (typeof response === 'string') return response;
      // Already gone is what was asked.
      return response.ok || response.status === 404 ? 'removed' : 'unavailable';
    },
    overview: async ({ actingUserId, req }) => {
      const response = await personCall(config, actingUserId, '/overview', {
        method: 'POST',
        body: JSON.stringify(req),
      });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = readKnown(OverviewRes, await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    overviewRecords: async ({ actingUserId, req }) => {
      const response = await personCall(config, actingUserId, '/overview/records', {
        method: 'POST',
        body: JSON.stringify(req),
      });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = readKnown(OverviewRecordsRes, await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    report: async ({ actingUserId, req }) => {
      const response = await personCall(config, actingUserId, '/reports', {
        method: 'POST',
        body: JSON.stringify(req),
      });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = ReportRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    month: async ({ actingUserId, req }) => {
      const response = await personCall(
        config,
        actingUserId,
        '/reports/month',
        { method: 'POST', body: JSON.stringify(req) },
        { decides: true },
      );
      if (typeof response === 'string') return response;
      if (response.ok) return 'done';
      return response.status === 422 ? 'refused' : 'unavailable';
    },
    tax: async ({ actingUserId, settings }) => {
      const response = await personCall(
        config,
        actingUserId,
        '/reports/tax',
        { method: 'PUT', body: JSON.stringify({ settings }) },
        { decides: true },
      );
      if (typeof response === 'string') return response;
      return response.ok ? 'saved' : 'unavailable';
    },
    ahead: async ({ actingUserId, storeId }) => {
      const response = await personCall(config, actingUserId, '/ahead', {
        method: 'POST',
        body: JSON.stringify(storeId === null ? {} : { storeId }),
      });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = AheadRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    aheadSettings: async ({ actingUserId, settings }) => {
      const response = await personCall(
        config,
        actingUserId,
        '/ahead/settings',
        { method: 'PUT', body: JSON.stringify(settings) },
        { decides: true },
      );
      if (typeof response === 'string') return response;
      return response.ok ? 'saved' : 'unavailable';
    },
    summary: async ({ actingUserId, day }) => {
      const response = await personCall(
        config,
        actingUserId,
        `/summary?${new URLSearchParams({ day }).toString()}`,
        { method: 'GET' },
      );
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = readKnown(SummaryRes, await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
  };
}

/** Tanya AI conversations, kept on the server only, as the person. */
export interface ConversationsPort {
  list(input: {
    readonly actingUserId: string;
    readonly asked: ConversationsReq;
  }): Promise<
    { readonly kind: 'listed'; readonly res: ConversationsRes } | { readonly kind: ChartsFailure }
  >;
  open(input: {
    readonly actingUserId: string;
    readonly id: string;
  }): Promise<
    | { readonly kind: 'opened'; readonly res: ConversationRes }
    | { readonly kind: ChartsFailure | 'gone' }
  >;
  /** A photo sent with one of its questions; null when it cannot be read now. */
  photo(input: {
    readonly actingUserId: string;
    readonly conversationId: string;
    readonly photoId: string;
  }): Promise<Uint8Array | null>;
  remove(input: {
    readonly actingUserId: string;
    readonly id: string;
  }): Promise<'removed' | ChartsFailure>;
  rate(input: {
    readonly actingUserId: string;
    readonly conversationId: string;
    readonly turnId: string;
    readonly helpful: boolean;
  }): Promise<'rated' | ChartsFailure>;
  /** Work an answer filled in is not wanted: its card stops offering to save it. */
  dropDraft(input: {
    readonly actingUserId: string;
    readonly conversationId: string;
    readonly turnId: string;
  }): Promise<'dropped' | ChartsFailure>;
  /** The person's word on a nightly AI finding: worth the look, or not a problem. */
  judge(input: {
    readonly actingUserId: string;
    readonly findingId: string;
    readonly verdict: AiFindingVerdict | null;
  }): Promise<'judged' | ChartsFailure>;
  /** The person's summary of a store day (today when absent) as a conversation, counted now. */
  openSummary(input: {
    readonly actingUserId: string;
    readonly day?: string | undefined;
  }): Promise<
    { readonly kind: 'opened'; readonly res: ConversationRes } | { readonly kind: ChartsFailure }
  >;
  /** Everything Tanya AI remembers for the person. */
  memories(input: {
    readonly actingUserId: string;
  }): Promise<
    { readonly kind: 'listed'; readonly res: MemoriesRes } | { readonly kind: ChartsFailure }
  >;
  forget(input: {
    readonly actingUserId: string;
    readonly id: string;
  }): Promise<'removed' | ChartsFailure>;
  share(input: {
    readonly actingUserId: string;
    readonly id: string;
  }): Promise<'shared' | ChartsFailure>;
  saw(input: { readonly actingUserId: string; readonly ids: readonly string[] }): Promise<void>;
  setLearning(input: {
    readonly actingUserId: string;
    readonly learns: boolean;
  }): Promise<'saved' | ChartsFailure>;
  /** What the person asked to be told later. */
  reminders(input: {
    readonly actingUserId: string;
  }): Promise<
    { readonly kind: 'listed'; readonly res: RemindersRes } | { readonly kind: ChartsFailure }
  >;
  /** Switches on the one an answer filled in. */
  startReminder(input: {
    readonly actingUserId: string;
    readonly turnId: string;
  }): Promise<'started' | ReminderRefusal | ChartsFailure>;
  switchReminder(input: {
    readonly actingUserId: string;
    readonly id: string;
    readonly active: boolean;
  }): Promise<'switched' | ReminderRefusal | ChartsFailure>;
  removeReminder(input: {
    readonly actingUserId: string;
    readonly id: string;
  }): Promise<'removed' | ChartsFailure>;
  /** Writes down a question asked out loud, to check before it is asked. */
  transcribe: TranscriberPort;
}

/** Why a reminder is not switched on: its one time is past, or the person keeps the most. */
export type ReminderRefusal = 'over' | 'full';

const REMINDER_REFUSAL: Readonly<Record<string, ReminderRefusal>> = {
  REMINDER_OVER: 'over',
  REMINDERS_FULL: 'full',
};

async function reminderRefusal(response: Response): Promise<ReminderRefusal | ChartsFailure> {
  const json = (await response.json().catch(() => null)) as {
    readonly error?: { readonly code?: unknown };
  } | null;
  return REMINDER_REFUSAL[String(json?.error?.code)] ?? 'unavailable';
}

export function createFetchConversations(config: AiTransportConfig): ConversationsPort {
  const call = (actingUserId: string, init: RequestInit, path: string) =>
    personCall(config, actingUserId, `/conversations${path}`, init);
  return {
    list: async ({ actingUserId, asked }) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(asked)) {
        if (value !== undefined) query.set(key, String(value));
      }
      const response = await call(
        actingUserId,
        { method: 'GET' },
        query.size === 0 ? '' : `?${query.toString()}`,
      );
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = ConversationsRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    open: async ({ actingUserId, id }) => {
      const response = await call(actingUserId, { method: 'GET' }, `/${encodeURIComponent(id)}`);
      if (typeof response === 'string') return { kind: response };
      if (response.status === 404) return { kind: 'gone' };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = readKnown(ConversationRes, await response.json().catch(() => null));
      return parsed.success ? { kind: 'opened', res: parsed.data } : { kind: 'unavailable' };
    },
    photo: async ({ actingUserId, conversationId, photoId }) => {
      const response = await call(
        actingUserId,
        { method: 'GET' },
        `/${encodeURIComponent(conversationId)}/photos/${encodeURIComponent(photoId)}`,
      );
      if (typeof response === 'string' || !response.ok) return null;
      return response.arrayBuffer().then(
        (bytes) => new Uint8Array(bytes),
        () => null,
      );
    },
    remove: async ({ actingUserId, id }) => {
      const response = await call(actingUserId, { method: 'DELETE' }, `/${encodeURIComponent(id)}`);
      if (typeof response === 'string') return response;
      // Already gone is what was asked.
      return response.ok || response.status === 404 ? 'removed' : 'unavailable';
    },
    rate: async ({ actingUserId, conversationId, turnId, helpful }) => {
      const response = await call(
        actingUserId,
        { method: 'PUT', body: JSON.stringify({ helpful }) },
        `/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/feedback`,
      );
      if (typeof response === 'string') return response;
      return response.ok ? 'rated' : 'unavailable';
    },
    dropDraft: async ({ actingUserId, conversationId, turnId }) => {
      const response = await call(
        actingUserId,
        { method: 'DELETE' },
        `/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/draft`,
      );
      if (typeof response === 'string') return response;
      return response.ok ? 'dropped' : 'unavailable';
    },
    judge: async ({ actingUserId, findingId, verdict }) => {
      const response = await personCall(
        config,
        actingUserId,
        `/findings/${encodeURIComponent(findingId)}/verdict`,
        { method: 'PUT', body: JSON.stringify({ verdict }) },
      );
      if (typeof response === 'string') return response;
      return response.ok ? 'judged' : 'unavailable';
    },
    openSummary: async ({ actingUserId, day }) => {
      const response = await personCall(config, actingUserId, '/summary/open', {
        method: 'POST',
        body: JSON.stringify(day === undefined ? {} : { day }),
      });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = readKnown(ConversationRes, await response.json().catch(() => null));
      return parsed.success ? { kind: 'opened', res: parsed.data } : { kind: 'unavailable' };
    },
    memories: async ({ actingUserId }) => {
      const response = await personCall(config, actingUserId, '/memories', { method: 'GET' });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = MemoriesRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    forget: async ({ actingUserId, id }) => {
      const response = await personCall(
        config,
        actingUserId,
        `/memories/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
      if (typeof response === 'string') return response;
      // Already gone is what was asked.
      return response.ok || response.status === 404 ? 'removed' : 'unavailable';
    },
    share: async ({ actingUserId, id }) => {
      const path = `/memories/${encodeURIComponent(id)}/share`;
      const response = await personCall(config, actingUserId, path, { method: 'POST' });
      if (typeof response === 'string') return response;
      return response.ok ? 'shared' : 'unavailable';
    },
    saw: async ({ actingUserId, ids }) => {
      await personCall(config, actingUserId, '/memories/seen', {
        method: 'POST',
        body: JSON.stringify({ ids: [...ids] } satisfies MemoriesSeenReq),
      });
    },
    setLearning: async ({ actingUserId, learns }) => {
      const response = await personCall(config, actingUserId, '/memories/learning', {
        method: 'PUT',
        body: JSON.stringify({ learns } satisfies LearningReq),
      });
      if (typeof response === 'string') return response;
      return response.ok ? 'saved' : 'unavailable';
    },
    reminders: async ({ actingUserId }) => {
      const response = await personCall(config, actingUserId, '/reminders', { method: 'GET' });
      if (typeof response === 'string') return { kind: response };
      if (!response.ok) return { kind: 'unavailable' };
      const parsed = RemindersRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'listed', res: parsed.data } : { kind: 'unavailable' };
    },
    startReminder: async ({ actingUserId, turnId }) => {
      const response = await personCall(config, actingUserId, '/reminders', {
        method: 'POST',
        body: JSON.stringify({ turnId } satisfies ReminderReq),
      });
      if (typeof response === 'string') return response;
      return response.ok ? 'started' : reminderRefusal(response);
    },
    switchReminder: async ({ actingUserId, id, active }) => {
      const response = await personCall(
        config,
        actingUserId,
        `/reminders/${encodeURIComponent(id)}`,
        { method: 'PUT', body: JSON.stringify({ active } satisfies ReminderSwitchReq) },
      );
      if (typeof response === 'string') return response;
      return response.ok ? 'switched' : reminderRefusal(response);
    },
    removeReminder: async ({ actingUserId, id }) => {
      const response = await personCall(
        config,
        actingUserId,
        `/reminders/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
      if (typeof response === 'string') return response;
      // Already gone is what was asked.
      return response.ok || response.status === 404 ? 'removed' : 'unavailable';
    },
    transcribe: fetchTranscriber(config),
  };
}
