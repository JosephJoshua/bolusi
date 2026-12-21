// The customer's status page explanation (docs/ai.md, "Status page explanation"): the technician's
// note for where a servisan stands becomes one or two plain sentences the customer can read. The
// model only rewords the note; what it wrote is checked here before it is shown, and anything that
// names a price, a time or a person is thrown away: the page then shows no explanation at all.
// Written once per note and kept in `repair_status_texts`, when a customer first opens the page.
import { createHash } from 'node:crypto';

import type { ForTenant } from '@bolusi/db-server';
import type { StatusNoteSource } from '@bolusi/modules/repair';

import { AiBudgetError } from './budget.js';
import { AiUnavailableError, type AiGateway, type AiRequest } from './gateway.js';

/** Changes when the prompt or the checks change, so kept explanations are written again. */
const VERSION = 1;
/** Two short sentences. */
export const STATUS_TEXT_MAX = 240;
const MAX_OUTPUT_TOKENS = 200;
/** How long a page waits for a first writing before it is served without one. */
export const STATUS_TEXT_WAIT_MS = 1_500;

const SYSTEM = `You write for the customer of a phone-repair shop in Indonesia, on the page where they
follow their repair. You are given the technician's own note. Reword it as one or two short
sentences in plain, polite Indonesian (address the customer as "Anda") that a person with little
schooling understands. Explain shop words simply (for example "LCD" is the screen, "IC" is a chip on
the phone's board).

Rules:
- Say only what the note says. Add no fact, cause, advice or reassurance of your own.
- Never mention a price, a cost, a discount or any amount of money.
- Never say when anything will happen: no date, day, hour or duration, no "soon".
- Never promise a result or a warranty.
- Never blame anyone: not the customer, a technician, the shop or a supplier. Never name a person.
- Leave out anything about the shop's own work that is not the customer's business (stock, staff,
  suppliers, internal reminders).
- Formal written Indonesian: no chat style, no "-nya" where the plain word will do ("Sparepart
  sedang dipesan", not "Sparepartnya sedang dipesan").
- No greeting, no thanks, no sign-off, no emoji. At most ${String(STATUS_TEXT_MAX)} characters.
- If nothing in the note is fit to tell the customer, answer with exactly: -`;

const STEP_SAID: Readonly<Record<StatusNoteSource['step'], string>> = {
  waiting_for_parts: 'The repair is waiting for a part.',
  repaired: 'The repair is finished.',
};

/** Long runs of digits are a phone number, an IMEI or an amount: none is the model's to see. */
const hideNumbers = (text: string): string => text.replace(/\d[\d.\s-]{4,}\d/g, '…');

/** The gateway request for one note. */
export function statusTextRequest(source: StatusNoteSource): AiRequest<string | null> {
  const facts = [
    STEP_SAID[source.step],
    `Phone: ${source.device}`,
    source.repairs.length === 0 ? null : `Repair: ${source.repairs.join(', ')}`,
    source.part === null ? null : `Part awaited: ${source.part}`,
    `Technician's note: ${hideNumbers(source.note) || '(none)'}`,
  ].filter((line) => line !== null);
  return {
    system: SYSTEM,
    messages: [{ role: 'user', parts: [{ kind: 'text', text: facts.join('\n') }] }],
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    parse: checkStatusText,
  };
}

/** Money: "Rp", or a number with a thousands word or a thousands group. */
const MONEY = /\brp\b|\d\s*(?:rb|ribu|jt|juta|k)\b|\d{1,3}[.,]\d{3}\b|\brupiah\b|\bgratis\b/i;
/** A time or a promise of one. */
const TIME =
  /\b(?:besok|lusa|hari ini|nanti (?:pagi|siang|sore|malam)|segera|secepatnya|sebentar lagi|minggu depan|bulan depan|senin|selasa|rabu|kamis|jumat|sabtu|minggu ini|pukul|jam \d|\d+\s*(?:hari|jam|menit|minggu|bulan))\b/i;
/** A promise of how it will turn out. */
const PROMISE = /\b(?:pasti|dijamin|garansi|jaminan)\b/i;

/**
 * What the model wrote, as the page may show it; null when there is nothing fit to show (the model
 * said so, or the text names money, a time or a promise). Throws for a reply that is no answer at
 * all, so the gateway tries the next model.
 */
export function checkStatusText(reply: string): string | null {
  const text = reply.replace(/\s+/g, ' ').trim();
  if (text === '') throw new Error('the reply is empty');
  if (text === '-') return null;
  if (text.length > STATUS_TEXT_MAX || MONEY.test(text) || TIME.test(text) || PROMISE.test(text)) {
    return null;
  }
  return text;
}

/** The note an explanation was written from, with what wrote it. */
export function statusTextHash(source: StatusNoteSource): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        VERSION,
        source.step,
        source.device,
        source.repairs,
        source.note,
        source.part,
      ]),
    )
    .digest('hex');
}

export interface StatusTextDeps {
  readonly forTenant: ForTenant;
  readonly ai?: AiGateway | undefined;
  readonly now: () => number;
}

type Link = { readonly tenantId: string; readonly storeId: string; readonly ticketId: string };

/** Writings under way, by servisan and note, so a page opened twice pays once. */
const writing = new Map<string, Promise<string | null>>();

async function write(
  deps: StatusTextDeps & { readonly ai: AiGateway },
  link: Link,
  source: StatusNoteSource,
  hash: string,
): Promise<string | null> {
  let result;
  try {
    // Charged to the servisan's store and the business, never to a person.
    result = await deps.ai.run(
      { tenantId: link.tenantId, storeId: link.storeId, userId: null },
      'writing',
      statusTextRequest(source),
    );
  } catch (error) {
    // No budget or no model now: nothing is kept, so a later visit tries again.
    if (error instanceof AiBudgetError || error instanceof AiUnavailableError) return null;
    throw error;
  }
  const row = {
    sourceHash: hash,
    text: result.value,
    model: result.model,
    createdAt: String(deps.now()),
  };
  await deps.forTenant(link.tenantId, (db) =>
    db
      .insertInto('repairStatusTexts')
      .values({ tenantId: link.tenantId, ticketId: link.ticketId, ...row })
      .onConflict((oc) => oc.columns(['tenantId', 'ticketId']).doUpdateSet(row))
      .execute(),
  );
  return result.value;
}

/**
 * The explanation the page shows for `source`: the kept one, else one written now when `mayWrite`
 * and it comes within the wait. Null shows none; a writing that takes longer is kept for the next
 * visit. A failure here never fails the page.
 */
export async function statusExplanation(
  deps: StatusTextDeps,
  link: Link,
  source: StatusNoteSource | null,
  mayWrite: boolean,
): Promise<string | null> {
  if (source === null) return null;
  const hash = statusTextHash(source);
  try {
    const kept = await deps.forTenant(link.tenantId, (db) =>
      db
        .selectFrom('repairStatusTexts')
        .select(['sourceHash', 'text'])
        .where('tenantId', '=', link.tenantId)
        .where('ticketId', '=', link.ticketId)
        .executeTakeFirst(),
    );
    if (kept?.sourceHash === hash) return kept.text;
    const ai = deps.ai;
    if (ai === undefined || !mayWrite) return null;
    const key = `${link.tenantId}:${link.ticketId}:${hash}`;
    let pending = writing.get(key);
    if (pending === undefined) {
      pending = write({ ...deps, ai }, link, source, hash)
        .catch(() => null)
        .finally(() => writing.delete(key));
      writing.set(key, pending);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), STATUS_TEXT_WAIT_MS);
    });
    return await Promise.race([pending, late]).finally(() => clearTimeout(timer));
  } catch {
    return null;
  }
}
