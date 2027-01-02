// Pelanggan's "Perlu dihubungi" list, the same on the phone and the PC: the follow-ups due today
// (follow-ups.ts) and the one move on each, writing the WhatsApp message. Opening WhatsApp is the
// follow-up, so the tap is recorded once the app opened and the row leaves the list. Each app only
// opens WhatsApp its own way.
import { useCallback, useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { REPAIR_PERMISSION } from './constants.js';
import { followUpReason, followUpUrl, type FollowUpRow } from './follow-ups.js';
import { dayClock } from './reminders.js';
import { useRepairQuery, useRepairRuntime, useStoreDisplayName } from './runtime.js';
import { type SendOutcome, whatsAppUrl } from '../shared/whatsapp.js';

export interface FollowUpsView {
  /** Whether this person contacts customers (takes phones in); without it, no list at all. */
  readonly shown: boolean;
  readonly query: QueryState<readonly FollowUpRow[]>;
  readonly runner: ActionRunner;
  /** Read the list again after it failed to load. */
  readonly retry: () => void;
  /** "Garansi berakhir besok" or "Sudah 3 bulan sejak servis". */
  readonly reason: (row: FollowUpRow) => string;
  /**
   * Write the message and open WhatsApp with `open`, then record the follow-up. `open` rejects when
   * nothing could open it (no WhatsApp on a phone); nothing is recorded then.
   */
  readonly send: (
    row: FollowUpRow,
    open: (url: string) => Promise<unknown>,
    link?: (number: string, text: string) => string,
  ) => Promise<SendOutcome>;
}

const NONE: readonly FollowUpRow[] = [];

export function useFollowUps(now: () => number): FollowUpsView {
  const runtime = useRepairRuntime();
  const shown = runtime.hasPermission(REPAIR_PERMISSION.intake);
  const storeName = useStoreDisplayName();
  const runner = useActionRunner();
  const [reloads, setReloads] = useState(0);
  const retry = useCallback(() => setReloads((n) => n + 1), []);
  // Read again each store day, as well as whenever the records change.
  const day = dayClock(now()).today;
  const query = useRepairQuery(
    async (rt) => (shown ? (await rt.query('listFollowUps', { now: now() })).rows : NONE),
    `listFollowUps:${String(day)}:${String(shown)}:${String(reloads)}`,
  );
  const send: FollowUpsView['send'] = async (row, open, link = whatsAppUrl) => {
    const url = followUpUrl(row, storeName, link);
    if (url === null) return 'unopened';
    try {
      await open(url);
    } catch {
      return 'unopened';
    }
    let outcome: SendOutcome = 'unrecorded';
    await runner.run(async () => {
      await runtime.run('recordReminder', { ticketId: row.ticketId, about: row.kind });
      outcome = 'sent';
    });
    return outcome;
  };
  return { shown, query, runner, retry, reason: (row) => followUpReason(row, now()), send };
}
