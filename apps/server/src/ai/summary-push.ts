// The evening (docs/ai.md, "Evening summary"): at closing time (22:00 WIT), once per business per
// day, the AI looks over the store day (ai/look.ts) and then the owners are told the summary is
// ready. Then Tanya AI learns from what was asked (ai/learning.ts). The push carries the day only; tapping it opens the summary in Tanya AI, counted then as
// the person who opens it. A look that fails never holds back the push.
import type { ForTenant } from '@bolusi/db-server';
import { latestSummaryDay, storeDayOf } from '@bolusi/schemas';

import type { AuthDirectory } from '../auth/directory.js';
import { sendSummaryReady, type PushDeliveryDeps } from '../push/fanout.js';

import { uuidv7 } from '../uuidv7.js';

import type { AiGateway } from './gateway.js';
import { learnAtNight } from './learning.js';
import { runNightlyLook } from './look.js';

/** How often the server looks whether a summary is due. */
const LOOK_EVERY_MS = 60_000;

export interface SummaryPushDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
  /** Absent when no model is configured: the summary is still told, without a look. */
  readonly ai?: AiGateway;
  readonly forTenant: ForTenant;
  readonly pushDelivery: PushDeliveryDeps;
  readonly now: () => number;
}

/** The store day whose summary is due at `now`, or null before closing time. */
export function summaryDueDay(now: number): string | null {
  const today = storeDayOf(now);
  return latestSummaryDay(now) === today ? today : null;
}

/**
 * Looks over and tells every business whose summary is due and not yet told. Each day is claimed
 * first, so a restart or a second server never looks or tells twice; one business's trouble never
 * stops the others.
 */
export async function sendDueSummaries(deps: SummaryPushDeps): Promise<void> {
  const now = deps.now();
  const day = summaryDueDay(now);
  if (day === null) return;
  const told: string[] = [];
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      const claimed = await deps.forTenant(tenantId, (db) =>
        db
          .insertInto('aiSummaryPushes')
          .values({ tenantId, day, sentAt: now })
          .onConflict((oc) => oc.columns(['tenantId', 'day']).doNothing())
          .returning('day')
          .executeTakeFirst(),
      );
      if (claimed === undefined) continue;
      if (deps.ai !== undefined) {
        try {
          await runNightlyLook(
            { ai: deps.ai, forTenant: deps.forTenant, now: deps.now, newId: uuidv7 },
            tenantId,
            day,
          );
        } catch (error) {
          console.error('nightly AI look failed', { tenantId, day, error });
        }
      }
      await sendSummaryReady(deps.pushDelivery, { tenantId, day });
      told.push(tenantId);
    } catch (error) {
      console.error('summary push failed', { tenantId, day, error });
    }
  }
  // Once everyone is told: nobody waits for what it learns (ai/learning.ts).
  if (deps.ai === undefined) return;
  for (const tenantId of told) {
    try {
      await learnAtNight(
        { ai: deps.ai, forTenant: deps.forTenant, now: deps.now, newId: uuidv7 },
        tenantId,
      );
    } catch (error) {
      console.error('learning at night failed', { tenantId, day, error });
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
