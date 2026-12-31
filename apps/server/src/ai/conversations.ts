// Tanya AI conversations (docs/ai.md, "Conversations"): each person's own questions and the answers
// worded then, kept on the server only, so a follow-up reads the earlier questions and a
// conversation can be opened again. Another person's conversation is never found.
import {
  AI_CONVERSATIONS_LISTED,
  AiDraft,
  AskRes,
  AskSource,
  SummaryRes,
  type AskedFile,
  type ConversationRes,
  type ConversationTurn,
  type ConversationsReq,
  type ConversationsRes,
  AskChoice,
  draftIdOf,
  draftsSent,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { sql } from 'kysely';
import { z } from 'zod';

import { ASK_HISTORY_TURNS, type AskTurn } from './ask.js';
import { filesOf } from './ask-files.js';
import { photosOf } from './ask-photos.js';
import { AskTrace, switchedIn } from './trace.js';
import type { AskRead } from './tool-kit.js';
import type { MemoryChange } from './notes.js';
import { recheckFindings } from './look.js';
import { visibleWeek } from './weekly.js';
import { changeMemories, rememberedIn, type Keeper, type MemoriesChanged } from './memories.js';
import { measurePermission, wordsIn } from './catalog.js';
import { stillReadable } from '../chat/lookup.js';
import { sentTasks, taskAsSent } from './task-draft.js';
import { whatsAppStillReadable } from '../whatsapp/lookup.js';
import type { ChatReader } from '../chat/service.js';
import { uuidv7 } from '../uuidv7.js';

/** A conversation's title: its first question, cut at a word. */
const TITLE_MAX = 80;

const StoredSources = z.array(AskSource);
/** Absent on an answer kept before what it read was: it is not shown again. */
const StoredReads = z
  .array(
    z.union([
      z.object({ permission: z.string(), storeIds: z.array(z.string()) }),
      z.object({ chats: z.array(z.string()), messages: z.array(z.string()) }),
      z.object({ numbers: z.array(z.string()), whatsApp: z.array(z.string()) }),
    ]),
  )
  .nullable();
const StoredTrace = AskTrace.nullable();
const StoredFollowUps = z.array(z.string());
const StoredChoices = z.array(AskChoice);
const StoredDrafts = z.array(AiDraft);
/** On a stored piece of work once the person let go of it: kept apart from the work itself. */
const StoredDrop = z.object({ dropped: z.literal(true) });

/** An answer's filled-in work, and which of it, by {@link draftIdOf}, the person let go of. */
export function readDrafts(
  turnId: string,
  raw: unknown,
): { readonly drafts: readonly AiDraft[]; readonly dropped: readonly string[] } {
  const stored = z.array(z.record(z.string(), z.unknown())).catch([]).parse(raw);
  // A draft's own shape is strict, so the mark comes off before it is read.
  const drafts = StoredDrafts.catch([]).parse(
    stored.map((one) =>
      Object.fromEntries(Object.entries(one).filter(([key]) => key !== 'dropped')),
    ),
  );
  return {
    drafts,
    dropped: drafts.flatMap((draft, i) =>
      StoredDrop.safeParse(stored[i]).success ? [draftIdOf(turnId, draft)] : [],
    ),
  };
}
const StoredSummary = SummaryRes.nullable();

function titleOf(question: string): string {
  if (question.length <= TITLE_MAX) return question;
  const cut = question.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Whether the conversation is the person's own. */
async function owns(db: TenantDb, userId: string, id: string): Promise<boolean> {
  const row = await db
    .selectFrom('aiConversations')
    .select('id')
    .where('id', '=', id)
    .where('userId', '=', userId)
    .executeTakeFirst();
  return row !== undefined;
}

type Readable = (permission: string) => Promise<readonly string[]>;

/**
 * Whether a kept answer is hidden from the person now: worded from something they may no longer read
 * in a store it covered, from a chat or WhatsApp number they may no longer read or a message deleted since, or from an AI finding
 * they may no longer see. A summary's findings are
 * replaced by their verdicts as they stand now.
 */
function hiddenCheck(
  db: TenantDb,
  { userId, tenantId }: ChatReader,
  readable: Readable,
): (reads: readonly AskRead[] | null, summary: SummaryRes | null) => Promise<boolean> {
  const allowed = new Map<string, ReadonlySet<string>>();
  const storesFor = async (permission: string): Promise<ReadonlySet<string>> => {
    let stores = allowed.get(permission);
    if (stores === undefined) {
      stores = new Set(await readable(permission));
      allowed.set(permission, stores);
    }
    return stores;
  };
  return async (reads, summary) => {
    let hidden = reads === null;
    for (const read of reads ?? []) {
      if ('chats' in read) {
        if (!(await stillReadable(db, { userId, tenantId }, read))) hidden = true;
        continue;
      }
      if ('numbers' in read) {
        const reader = { userId, storeIds: [...(await storesFor(REPAIR_PERMISSION.intake))] };
        const { numbers, whatsApp: messages } = read;
        if (!(await whatsAppStillReadable(db, reader, { numbers, messages }))) hidden = true;
        continue;
      }
      const stores = await storesFor(read.permission);
      if (!read.storeIds.every((id) => stores.has(id))) hidden = true;
    }
    // A summary is shown again only while every figure in it may still be read in its store, and
    // every AI finding in it may still be seen; each finding shows its verdict as it stands now.
    for (const store of summary?.stores ?? []) {
      for (const figure of [...store.figures, ...store.checks]) {
        const stores = await storesFor(measurePermission(figure.measure));
        if (!stores.has(store.id)) hidden = true;
      }
    }
    if (summary?.findings !== undefined) {
      const findings = await recheckFindings(db, summary.findings, { userId, readable });
      if (findings === null) hidden = true;
      else summary.findings = findings;
    }
    if (summary?.week !== undefined) {
      const week = await visibleWeek(db, summary.week.to, { tenantId, userId });
      if (week === null) hidden = true;
      else summary.week = week;
    }
    return hidden;
  };
}

/** What a summary's figures were read with. */
const summaryReads = (summary: SummaryRes | null): AskRead[] =>
  (summary?.stores ?? []).flatMap((store) =>
    [...store.figures, ...store.checks].map((figure) => ({
      permission: measurePermission(figure.measure),
      storeIds: [store.id],
    })),
  );

/**
 * The last questions of the person's own conversation, oldest first; null when not theirs. An
 * answer the conversation would not show them again is not sent to the model either.
 */
export async function conversationHistory(
  db: TenantDb,
  person: ChatReader,
  id: string,
  readable: Readable,
): Promise<AskTurn[] | null> {
  if (!(await owns(db, person.userId, id))) return null;
  const rows = await db
    .selectFrom('aiTurns')
    .select(['id', 'question', 'answer', 'reads', 'trace', 'drafts', 'summary'])
    .where('conversationId', '=', id)
    .orderBy('createdAt', 'desc')
    .limit(ASK_HISTORY_TURNS)
    .execute();
  const isHidden = hiddenCheck(db, person, readable);
  const turnIds = rows.map((row) => row.id);
  const photos = await photosOf(db, turnIds);
  const files = await filesOf(db, turnIds);
  const turns: AskTurn[] = [];
  for (const row of rows.reverse()) {
    const reads = StoredReads.catch(null).parse(row.reads);
    const summary = StoredSummary.catch(null).parse(row.summary);
    const trace = StoredTrace.catch(null).parse(row.trace);
    const hidden = await isHidden(reads, summary);
    turns.push({
      question: row.question,
      answer: hidden ? null : row.answer,
      // The names stay known, so a question that says one is still sent without it.
      trace: hidden && trace !== null ? { ...trace, rounds: [] } : trace,
      reads: hidden ? [] : [...(reads ?? []), ...summaryReads(summary)],
      // A week's findings are written from what people typed.
      private: trace?.private === true || summary?.week !== undefined,
      turnId: row.id,
      photoIds: photos.get(row.id) ?? [],
      files: files.get(row.id) ?? [],
      ...readDrafts(row.id, row.drafts),
    });
  }
  return turns;
}

export interface NewTurn {
  readonly tenantId: string;
  readonly keeper: Keeper;
  /** Absent: the question starts a conversation. */
  readonly conversationId: string | undefined;
  /** The device's own id for the question, which the answer is kept under. */
  readonly turnId?: string | undefined;
  readonly question: string;
  /** One Tanya AI offered, tapped. */
  readonly offered?: boolean | undefined;
  /** Nobody asked it: a reminder of theirs came. */
  readonly reminded?: true;
  readonly answer: string | null;
  readonly sources: readonly AskSource[];
  readonly reads: readonly AskRead[];
  readonly trace: AskTrace | null;
  readonly followUps: readonly string[];
  readonly choices?: readonly AskChoice[];
  readonly drafts: readonly AiDraft[];
  /** The drafts the person let go of with this. */
  readonly dropped?: readonly string[];
  readonly memory: readonly MemoryChange[];
  /** The stored photos it came with (ask-photos.ts). */
  readonly photoIds?: readonly string[];
  /** The files it came with, as they were kept (ask-files.ts). */
  readonly files?: readonly AskedFile[];
  readonly today: string;
  readonly now: number;
}

/**
 * Keeps a question and its answer, starting its conversation when it has none. Conversations are
 * kept until the person deletes them.
 */
export async function keepTurn(
  db: TenantDb,
  turn: NewTurn,
): Promise<{ conversationId: string; turnId: string } & MemoriesChanged> {
  const conversationId = turn.conversationId ?? uuidv7(turn.now);
  if (turn.conversationId === undefined) {
    await db
      .insertInto('aiConversations')
      .values({
        tenantId: turn.tenantId,
        id: conversationId,
        userId: turn.keeper.userId,
        // A file sent without words is asked about in the same words each time: its name tells it.
        title: titleOf(
          (turn.offered === true && turn.files?.[0]?.name.replace(/\.\w{1,5}$/, '')) ||
            turn.question,
        ),
        createdAt: String(turn.now),
        updatedAt: String(turn.now),
      })
      .execute();
  } else {
    await db
      .updateTable('aiConversations')
      .set({ updatedAt: String(turn.now) })
      .where('id', '=', conversationId)
      .where('userId', '=', turn.keeper.userId)
      .execute();
  }
  if (turn.dropped !== undefined && turn.conversationId !== undefined) {
    await dropDrafts(db, turn.keeper.userId, turn.conversationId, turn.dropped);
  }
  const turnId = turn.turnId ?? uuidv7(turn.now);
  await db
    .insertInto('aiTurns')
    .values({
      tenantId: turn.tenantId,
      id: turnId,
      conversationId,
      question: turn.question,
      offered: turn.offered === true,
      reminded: turn.reminded === true,
      answer: turn.answer,
      sources: JSON.stringify(turn.sources),
      reads: JSON.stringify(turn.reads),
      trace: turn.trace === null ? null : JSON.stringify(turn.trace),
      followUps: JSON.stringify(turn.followUps),
      choices: JSON.stringify(turn.choices ?? []),
      drafts: JSON.stringify(turn.drafts),
      today: turn.today,
      createdAt: String(turn.now),
    })
    .execute();
  if (turn.photoIds !== undefined && turn.photoIds.length > 0) {
    await db
      .insertInto('aiTurnPhotos')
      .values(
        turn.photoIds.map((id, position) => ({ tenantId: turn.tenantId, id, turnId, position })),
      )
      .execute();
  }
  if (turn.files !== undefined && turn.files.length > 0) {
    await db
      .insertInto('aiTurnFiles')
      .values(
        turn.files.map(({ id, name, kind, sizeBytes }, position) => ({
          tenantId: turn.tenantId,
          id,
          turnId,
          position,
          name,
          kind,
          sizeBytes,
        })),
      )
      .execute();
  }
  return { conversationId, turnId, ...(await changeMemories(db, { ...turn, turnId })) };
}

/**
 * The person's own conversations, newest first, a page at a time. A search looks in what the
 * person asked, never in the answers: some may be worded from what they may no longer read.
 */
export async function listConversations(
  db: TenantDb,
  userId: string,
  { search, before, beforeId }: ConversationsReq,
): Promise<ConversationsRes> {
  const said = (column: string) => wordsIn(sql.ref(column), search ?? '');
  const rows = await db
    .selectFrom('aiConversations as c')
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('aiTurns as t')
          .select('t.question')
          .whereRef('t.conversationId', '=', 'c.id')
          .where(search === undefined ? sql<boolean>`false` : said('t.question'))
          .orderBy('t.createdAt')
          .limit(1)
          .as('hit'),
      (join) => join.onTrue(),
    )
    .select([
      'c.id',
      'c.title',
      'c.updatedAt',
      'hit.question',
      (search === undefined ? sql<boolean>`true` : said('c.title')).as('titled'),
    ])
    .where('c.userId', '=', userId)
    .$if(search !== undefined, (query) =>
      query.where((eb) => eb.or([said('c.title'), eb('hit.question', 'is not', null)])),
    )
    .$if(before !== undefined && beforeId !== undefined, (query) =>
      query.where(
        sql<boolean>`(c.updated_at, c.id) < (${String(before)}::bigint, ${beforeId}::uuid)`,
      ),
    )
    .orderBy('c.updatedAt', 'desc')
    .orderBy('c.id', 'desc')
    .limit(AI_CONVERSATIONS_LISTED + 1)
    .execute();
  return {
    conversations: rows.slice(0, AI_CONVERSATIONS_LISTED).map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: Number(row.updatedAt),
      found: row.titled ? null : row.question,
    })),
    more: rows.length > AI_CONVERSATIONS_LISTED,
  };
}

/**
 * One of the person's own conversations, oldest question first; null when not theirs. An answer
 * worded from a figure they may no longer read, in any store it covered, is not shown again.
 */
export async function readConversation(
  db: TenantDb,
  person: ChatReader,
  id: string,
  readable: Readable,
  /** The reading device's store: work filled in for another is not saved on it. */
  storeId: string | null,
): Promise<ConversationRes | null> {
  const conversation = await db
    .selectFrom('aiConversations')
    .select(['id', 'title'])
    .where('id', '=', id)
    .where('userId', '=', person.userId)
    .executeTakeFirst();
  if (conversation === undefined) return null;
  const rows = await db
    .selectFrom('aiTurns')
    .select([
      'id',
      'question',
      'answer',
      'sources',
      'reads',
      'trace',
      'followUps',
      'choices',
      'drafts',
      'summary',
      'today',
      'helpful',
      'reminded',
      'createdAt',
    ])
    .where('conversationId', '=', id)
    .orderBy('createdAt')
    .execute();
  const isHidden = hiddenCheck(db, person, readable);
  const remembered = await rememberedIn(
    db,
    person.userId,
    rows.map((row) => row.id),
  );
  const turnIds = rows.map((row) => row.id);
  const photos = await photosOf(db, turnIds);
  const files = await filesOf(db, turnIds);
  const draftsOf = new Map(rows.map((row) => [row.id, readDrafts(row.id, row.drafts)] as const));
  const sent = await sentTasks(
    db,
    person.userId,
    [...draftsOf].flatMap(([turnId, { drafts }]) =>
      drafts.flatMap((draft) => (draft.kind === 'chat.task' ? [draftIdOf(turnId, draft)] : [])),
    ),
  );
  const turns: ConversationTurn[] = [];
  for (const row of rows) {
    const sources = StoredSources.catch([]).parse(row.sources);
    const filledIn = draftsOf.get(row.id);
    const drafts = (filledIn?.drafts ?? [])
      .map((draft) =>
        draft.kind === 'chat.task' ? taskAsSent(draft, draftIdOf(row.id, draft), sent) : draft,
      )
      .map((draft) =>
        draft.kind === 'repair.message' ||
        draft.kind === 'chat.task' ||
        draft.kind === 'assistant.reminder' ||
        draft.store === undefined ||
        ('of' in draft && draft.of === 'business') ||
        draft.store.id === storeId
          ? draft
          : { ...draft, elsewhere: true },
      );
    const summary = StoredSummary.catch(null).parse(row.summary);
    const choices = StoredChoices.catch([]).parse(row.choices);
    const hidden = await isHidden(StoredReads.catch(null).parse(row.reads), summary);
    const switched = [...switchedIn(AskTrace.nullable().catch(null).parse(row.trace)).keys()];
    turns.push({
      id: row.id,
      question: row.question,
      answer: hidden ? null : row.answer,
      sources: hidden ? [] : sources,
      ...(hidden ? { hidden: true } : {}),
      today: row.today,
      followUps: hidden ? [] : StoredFollowUps.catch([]).parse(row.followUps),
      ...(choices.length === 0 || hidden ? {} : { choices }),
      ...(hidden ? {} : draftsSent(drafts)),
      ...((filledIn?.dropped.length ?? 0) === 0 ? {} : { dropped: [...filledIn!.dropped] }),
      ...(!hidden && remembered.has(row.id) ? { remembered: remembered.get(row.id)! } : {}),
      ...(hidden || switched.length === 0 ? {} : { switched }),
      ...(summary === null || hidden ? {} : { summary }),
      helpful: row.helpful,
      ...(row.reminded ? { reminded: true } : {}),
      ...(photos.has(row.id) ? { photos: [...photos.get(row.id)!] } : {}),
      ...(files.has(row.id) ? { files: [...files.get(row.id)!] } : {}),
      askedAt: Number(row.createdAt),
    });
  }
  return { id: conversation.id, title: conversation.title, turns };
}

/**
 * The answer kept under a question's own id, as `readConversation` shows it again; null when the
 * person has none. `dropped` is all the conversation let go of, which this answer may have done.
 */
export async function answerKept(
  db: TenantDb,
  person: ChatReader,
  turnId: string,
  readable: Readable,
  storeId: string | null,
): Promise<AskRes | null> {
  const row = await db
    .selectFrom('aiTurns')
    .select('conversationId')
    .where('id', '=', turnId)
    .executeTakeFirst();
  const conversation =
    row === undefined
      ? null
      : await readConversation(db, person, row.conversationId, readable, storeId);
  const turn = conversation?.turns.find((one) => one.id === turnId);
  if (conversation == null || turn === undefined) return null;
  const dropped = conversation.turns.flatMap((one) => one.dropped ?? []);
  return AskRes.parse({
    ...turn,
    conversationId: conversation.id,
    turnId,
    ...(dropped.length === 0 ? {} : { dropped }),
  });
}

/** Holds the person's conversation until the transaction ends, so no question joins it meanwhile. */
export async function holdConversation(db: TenantDb, userId: string, id: string): Promise<boolean> {
  const held = await db
    .selectFrom('aiConversations')
    .select('id')
    .where('id', '=', id)
    .where('userId', '=', userId)
    .forUpdate()
    .executeTakeFirst();
  return held !== undefined;
}

export async function deleteConversation(db: TenantDb, userId: string, id: string): Promise<void> {
  await db
    .deleteFrom('aiConversations')
    .where('id', '=', id)
    .where('userId', '=', userId)
    .execute();
}

/** Records whether an answer helped; false when the turn is not in the person's conversation. */
export async function rateTurn(
  db: TenantDb,
  userId: string,
  conversationId: string,
  turnId: string,
  helpful: boolean,
): Promise<boolean> {
  if (!(await owns(db, userId, conversationId))) return false;
  const updated = await db
    .updateTable('aiTurns')
    .set({ helpful })
    .where('id', '=', turnId)
    .where('conversationId', '=', conversationId)
    .executeTakeFirst();
  return Number(updated.numUpdatedRows) > 0;
}

/**
 * Lets go of these drafts of the person's own conversation, by {@link draftIdOf}, so they are not
 * saved from their cards any more. What was saved already stays. The number of answers that held any.
 */
export async function dropDrafts(
  db: TenantDb,
  userId: string,
  conversationId: string,
  draftIds: readonly string[],
): Promise<number> {
  if (draftIds.length === 0 || !(await owns(db, userId, conversationId))) return 0;
  const isNamed = sql<boolean>`COALESCE(one->>'id', ai_turns.id::text) IN (${sql.join(draftIds)})`;
  const updated = await db
    .updateTable('aiTurns')
    .set({
      drafts: sql`(SELECT jsonb_agg(CASE WHEN ${isNamed} THEN one || '{"dropped": true}'::jsonb ELSE one END ORDER BY nth) FROM jsonb_array_elements(drafts) WITH ORDINALITY AS kept(one, nth))`,
    })
    .where('conversationId', '=', conversationId)
    .where(
      sql<boolean>`EXISTS (SELECT 1 FROM jsonb_array_elements(drafts) AS one WHERE ${isNamed})`,
    )
    .executeTakeFirst();
  return Number(updated.numUpdatedRows);
}

/**
 * The person's summary of a store day as a conversation of theirs: the same day opens the same
 * conversation, its first turn counted again so it shows the day as it stands now, and any
 * follow-up questions kept below it.
 */
export async function keepSummary(
  db: TenantDb,
  args: {
    readonly tenantId: string;
    readonly userId: string;
    readonly summary: SummaryRes;
    readonly title: string;
    readonly answer: string;
    readonly today: string;
    readonly now: number;
  },
): Promise<string> {
  const found = await db
    .selectFrom('aiConversations')
    .select('id')
    .where('userId', '=', args.userId)
    .where('summaryDay', '=', args.summary.day)
    .executeTakeFirst();
  if (found !== undefined) {
    const first = await db
      .selectFrom('aiTurns')
      .select('id')
      .where('conversationId', '=', found.id)
      .orderBy('createdAt')
      .limit(1)
      .executeTakeFirstOrThrow();
    await db
      .updateTable('aiTurns')
      .set({ answer: args.answer, summary: JSON.stringify(args.summary), today: args.today })
      .where('id', '=', first.id)
      .execute();
    await db
      .updateTable('aiConversations')
      .set({ updatedAt: String(args.now) })
      .where('id', '=', found.id)
      .execute();
    return found.id;
  }
  const { conversationId } = await keepTurn(db, {
    tenantId: args.tenantId,
    keeper: { userId: args.userId, owner: false },
    conversationId: undefined,
    question: args.title,
    answer: args.answer,
    sources: [],
    reads: [],
    trace: null,
    followUps: [],
    drafts: [],
    memory: [],
    today: args.today,
    now: args.now,
  });
  await db
    .updateTable('aiConversations')
    .set({ summaryDay: args.summary.day })
    .where('id', '=', conversationId)
    .execute();
  await db
    .updateTable('aiTurns')
    .set({ summary: JSON.stringify(args.summary) })
    .where('conversationId', '=', conversationId)
    .execute();
  return conversationId;
}
