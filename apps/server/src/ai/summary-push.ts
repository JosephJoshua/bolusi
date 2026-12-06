// The evening summary push (docs/ai.md, "Evening summary"): at closing time (22:00 WIT) each
// business's owners are told the store day is ready, once per business per day. The push carries
// the day only; tapping it opens the summary in Tanya AI, counted then as the person who opens it.
import type { ForTenant } from '@bolusi/db-server';

import type { AuthDirectory } from '../auth/directory.js';
import { sendSummaryReady, type PushDeliveryDeps } from '../push/fanout.js';

import { storeDay } from './ask.js';

/** Closing time, store hours (WIT, UTC+9): stores close at 22:00. */
export const SUMMARY_PUSH_HOUR = 22;

/** How often the server looks whether a summary is due. */
const LOOK_EVERY_MS = 60_000;

export interface SummaryPushDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findSummaryPushTenants'>;
  readonly forTenant: ForTenant;
  readonly pushDelivery: PushDeliveryDeps;
  readonly now: () => number;
}

/** The store day whose summary is due at `now`, or null before closing time. */
export function summaryDueDay(now: number): string | null {
  const hour = new Date(now + 9 * 3_600_000).getUTCHours();
  return hour >= SUMMARY_PUSH_HOUR ? storeDay(now) : null;
}

/**
 * Tells every business whose summary is due and not yet told. Each day is claimed first, so a
 * restart or a second server never tells it twice; one business's trouble never stops the others.
 */
export async function sendDueSummaries(deps: SummaryPushDeps): Promise<void> {
  const now = deps.now();
  const day = summaryDueDay(now);
  if (day === null) return;
  for (const tenantId of await deps.authDirectory.findSummaryPushTenants()) {
    try {
      const claimed = await deps.forTenant(tenantId, (db) =>
        db
          .insertInto('aiSummaryPushes')
          .values({ tenantId, day, sentAt: now })
          .onConflict((oc) => oc.columns(['tenantId', 'day']).doNothing())
          .returning('day')
          .executeTakeFirst(),
      );
      if (claimed !== undefined) await sendSummaryReady(deps.pushDelivery, { tenantId, day });
    } catch (error) {
      console.error('summary push failed', { tenantId, day, error });
    }
  }
}

/** Looks every minute until stopped; one look at a time. */
export function startSummaryPush(deps: SummaryPushDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendDueSummaries(deps)
      .catch((error: unknown) => console.error('summary push failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
