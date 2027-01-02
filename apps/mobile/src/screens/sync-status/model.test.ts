// The Sync Status screen (design-system §8.4/§4; 03 §8/§10; 01 §5.2).
//
// The suite is organised around the screen's thesis: OFFLINE IS NOT A PROBLEM. The first describe
// block is the one that matters — it drives the states that most apps render identically (offline
// vs broken) and asserts they come out different.
//
// Boundary ages are computed from the EXPORTED 03 §8 constants; there is no numeric age literal in
// this file (this task's acceptance says so explicitly).
import { formatShortDate, formatTime, formatRelative, t } from '@bolusi/i18n';
import { describe, expect, test } from 'vitest';

import {
  STALENESS_STALE_MS,
  STALENESS_WARNING_MS,
  type SyncLoopState,
  type SyncState,
} from '@bolusi/core';

import {
  dataArriving,
  dataStalled,
  firstSyncLines,
  firstSyncPercent,
  isOfflineButHealthy,
  lastContactLine,
  manualSync,
  manualSyncErrorShown,
  mediaQueue,
  reassurance,
  REASSURANCE_KEY,
  showsRejectedSection,
  staleness,
  syncChipState,
  syncLead,
  syncProblems,
  SYNC_TITLE_KEY,
  photosWaiting,
  problemWords,
  soleProblem,
  syncTitle,
  syncTitleState,
  clockOff,
  reassuranceMessage,
  type MediaRow,
  type RejectedOpRow,
  type SyncStatusInput,
} from '@bolusi/device/models/sync-status/model';

const NOW = 1_700_000_000_000;

/**
 * `@bolusi/core`'s `SyncState` (task 15), replacing task 24's local stopgap. Two renames came with
 * the repoint and both are the real shape, not a preference: `lastServerTimeAt` →
 * `lastServerTimeReceivedAt`, and `loopState` is GONE — 03 §10 keeps the loop state in memory, so
 * it is not a column and not on this record. It arrives on `SyncStatusInput` instead.
 */
function state(overrides: Partial<SyncState> = {}): SyncState {
  return {
    cursor: 0,
    devicesDirectoryVersion: 0,
    lastSuccessfulSyncAt: NOW,
    lastPushAt: null,
    lastPullAt: null,
    pushHalted: false,
    syncDisabled: false,
    syncDisabledReason: null,
    lastSyncError: null,
    backoffUntil: null,
    tokenRejectedSince: null,
    tokenRejectedCount: 0,
    readSet: null,
    backfill: null,
    resendRefusedAfter: null,
    lastServerTime: NOW,
    lastServerTimeReceivedAt: NOW,
    ...overrides,
  };
}

function input(overrides: Partial<SyncStatusInput> = {}): SyncStatusInput {
  return {
    state: state(),
    loopState: 'idle' satisfies SyncLoopState,
    pendingOperationCount: 0,
    pendingMediaCount: 0,
    rejected: [],
    colleagueRefusals: [],
    quarantined: [],
    media: [],
    isOffline: false,
    manualSyncBusy: false,
    manualSyncError: null,
    firstSync: null,
    now: NOW,
    ...overrides,
  };
}

function rejectedRow(code: string): RejectedOpRow {
  return {
    opId: `op-${code}`,
    type: 'notes.note_created',
    at: NOW,
    rejectionCode: code,
    rejectionReason: 'detail',
    subject: null,
  };
}

describe('THE THESIS — offline is a normal state, not an error', () => {
  test('offline with nothing wrong raises NO problem at all', () => {
    const given = input({ isOffline: true });
    expect(syncProblems(given)).toEqual([]);
    expect(isOfflineButHealthy(given)).toBe(true);
  });

  test('offline with a pile of pending work STILL raises no problem — unsynced ≠ unsaved (§4.3)', () => {
    // The routine case for this shop: days offline, dozens of local ops. Nothing here is wrong.
    const given = input({ isOffline: true, pendingOperationCount: 47, pendingMediaCount: 12 });
    expect(syncProblems(given)).toEqual([]);
    expect(isOfflineButHealthy(given)).toBe(true);
    // And the app says so as a RECEIPT, not a warning.
    expect(reassurance(given)).toEqual({ kind: 'savedHere', pendingOperationCount: 47 });
    expect(REASSURANCE_KEY.savedHere).toBe('sync.status.savedHere');
  });

  test('the offline chip is the neutral `offline`, never `attention` (§4 rule 6)', () => {
    expect(syncChipState(input({ isOffline: true }))).toBe('offline');
    expect(syncChipState(input({ isOffline: true, pendingOperationCount: 47 }))).toBe('offline');
  });

  test('a push attempted while offline still reads offline, never "sending"', () => {
    // A new change starts a push even offline (the append trigger); it fails at once.
    expect(syncChipState(input({ isOffline: true, loopState: 'pushing' }))).toBe('offline');
    expect(syncChipState(input({ isOffline: true, loopState: 'pulling' }))).toBe('offline');
    expect(syncTitleState(input({ isOffline: true, loopState: 'pushing' }))).toBe('offline');
  });

  test('being offline NEVER disables manual sync — the loop decides, not NetInfo', () => {
    expect(manualSync(input({ isOffline: true }))).toEqual({ kind: 'ready' });
  });

  test.each([
    [
      'a revoked device',
      input({
        isOffline: true,
        state: state({ syncDisabled: true, syncDisabledReason: 'device_revoked' }),
      }),
    ],
    ['a broken chain', input({ isOffline: true, state: state({ pushHalted: true }) })],
    ['a rejected op', input({ isOffline: true, rejected: [rejectedRow('SCHEMA_INVALID')] })],
    [
      'a quarantined op',
      input({ isOffline: true, quarantined: [{ opId: 'op-1', deviceId: 'device-2' }] }),
    ],
  ])('offline + %s IS a problem — the distinction survives being offline', (_label, given) => {
    // The other half of the thesis: "offline is fine" must not become "offline hides everything".
    // Each of these means data is not where the user thinks it is, and being offline changes nothing
    // about that.
    expect(syncProblems(given).length).toBeGreaterThan(0);
    expect(isOfflineButHealthy(given)).toBe(false);
    expect(syncChipState(given)).toBe('attention');
    expect(reassurance(given).kind).toBe('attention');
  });
});

describe('staleness tiers, in both directions (03 §8)', () => {
  const syncedAt = (age: number): SyncState =>
    state({ lastSuccessfulSyncAt: NOW - age, lastServerTime: NOW, lastServerTimeReceivedAt: NOW });

  test('each tier starts at its threshold, and a sync heals it', () => {
    const level = (age: number) => staleness(input({ state: syncedAt(age) }));
    expect(level(STALENESS_WARNING_MS - 1)).toBe('fresh');
    expect(level(STALENESS_WARNING_MS)).toBe('warning');
    expect(level(STALENESS_STALE_MS)).toBe('stale');
    expect(level(0)).toBe('fresh');
  });

  test('old data is said on the line about the last contact, and only while it is old', () => {
    const line = (age: number, over: Partial<SyncStatusInput> = {}) =>
      lastContactLine(input({ state: syncedAt(age), ...over }));
    const relative = (age: number) => formatRelative(age);
    expect(line(0)).toBe(t('sync.status.lastSynced', { relative: relative(0) }));
    const twoDays = 2 * STALENESS_STALE_MS;
    const old = t('sync.status.lastSyncedOld', { relative: relative(twoDays) });
    expect(line(twoDays, { isOffline: true })).toBe(old);
    // Nothing gets through: the page's answer says it, so the line does not say it again.
    expect(line(twoDays, { loopState: 'backoff' })).toBe(
      t('sync.status.lastSynced', { relative: relative(twoDays) }),
    );
  });
});

describe('the counters are DERIVED — no stored count column exists to read (01 §5.2)', () => {
  test('SyncState carries no count field: the type makes the bug unwritable', () => {
    // 01 §5.2: `pendingOperationCount` / `pendingMediaCount` are derived queries, NEVER stored.
    // The strongest available assertion is structural — the record genuinely has no such key, so a
    // screen cannot read one even by accident. A test that merely checked the rendered number would
    // pass just as happily against a stored column.
    const record: SyncState = state();
    // The key list is @bolusi/core's `SyncState` (task 15), not task 24's stopgap. `loopState` is
    // absent for the same reason the counts are: 03 §10 keeps the loop state in memory, so it is
    // not a column — the record and the DDL agree by construction.
    expect(Object.keys(record).sort()).toEqual([
      'backfill',
      'backoffUntil',
      'cursor',
      'devicesDirectoryVersion',
      'lastPullAt',
      'lastPushAt',
      'lastServerTime',
      'lastServerTimeReceivedAt',
      'lastSuccessfulSyncAt',
      'lastSyncError',
      'pushHalted',
      'readSet',
      'resendRefusedAfter',
      'syncDisabled',
      'syncDisabledReason',
      'tokenRejectedCount',
      'tokenRejectedSince',
    ]);
    expect(record).not.toHaveProperty('pendingOperationCount');
    expect(record).not.toHaveProperty('pendingMediaCount');
  });

  test('the counts arrive alongside the state and are what the screen renders', () => {
    const given = input({ pendingOperationCount: 3, pendingMediaCount: 2 });
    expect(reassurance(given)).toEqual({ kind: 'savedHere', pendingOperationCount: 3 });
  });

  test('pending media alone is its OWN state — not savedHere (task 147: was the pinned asymmetry)', () => {
    // BEFORE task 147 this asserted `savedHere`, which was the bug's other half: `savedHere` carries
    // the OP count, so media-only rendered "0 changes not sent yet" while the media counter said 3.
    // The honest answer is `photosPending` — ops sent, photos still on their own drain (FR-1138). This
    // is NOT the old assertion inverted: it names a distinct arm AND pins the KEY the screen renders,
    // and the two controls below prove it is neither `allSent` nor `savedHere`.
    const answer = reassurance(input({ pendingMediaCount: 2 }));
    expect(answer.kind).toBe('photosPending');
    expect(REASSURANCE_KEY[answer.kind]).toBe('sync.status.photosPending');
    // It still means "your work is in hand and safe": distinct from allSent, and never a problem.
    expect(answer.kind).not.toBe('allSent');
    expect(syncProblems(input({ pendingMediaCount: 2 }))).toEqual([]);
    // Ops pending OUTRANKS media in the tier-1 line: with real ops to report, savedHere leads and
    // carries the op count (the media counter card still shows the photos).
    expect(reassurance(input({ pendingOperationCount: 1, pendingMediaCount: 2 }))).toEqual({
      kind: 'savedHere',
      pendingOperationCount: 1,
    });
  });
});

describe('the reassurance line reads REASSURANCE_KEY — the map the screen renders (task 65, §2.8)', () => {
  // `SyncStatusScreen`'s tier-1 sentence renders `t(REASSURANCE_KEY[reassurance(input).kind])`, so
  // the map is on the shipping path: break a slot and both the screen AND these assertions change.
  // Each case DRIVES the state through `reassurance()` (never a static restatement of the map) and
  // asserts the resulting KEY — the stable identifier, never the localized copy.
  test.each([
    ['allSent', input(), 'sync.status.upToDate'],
    ['savedHere', input({ pendingOperationCount: 3 }), 'sync.status.savedHere'],
    ['photosPending', input({ pendingMediaCount: 3 }), 'sync.status.photosPending'],
    ['syncing', input({ loopState: 'pushing' }), 'sync.status.syncing'],
    ['syncing', input({ loopState: 'pulling' }), 'sync.status.syncing'],
    [
      'attention',
      input({ rejected: [rejectedRow('BAD_SIGNATURE')] }),
      'sync.status.attentionReassurance',
    ],
  ] as const)('%s renders %s', (kind, given, key) => {
    const answer = reassurance(given);
    expect(answer.kind).toBe(kind);
    expect(REASSURANCE_KEY[answer.kind]).toBe(key);
  });

  test('the map covers every reassurance kind and no more (T-14 denominator)', () => {
    // If a `Reassurance` arm were added and the map not extended, `satisfies Record<…>` would fail to
    // compile; this pins the runtime shape so a silently-narrowed map cannot pass vacuously.
    expect(Object.keys(REASSURANCE_KEY).sort()).toEqual([
      'allSent',
      'attention',
      'heldForOwner',
      'photosPending',
      'savedHere',
      'syncing',
      'unreached',
    ]);
  });
});

describe('the header chip maps all five states from the same fixtures (§8.1)', () => {
  test.each([
    ['synced', input()],
    ['pending', input({ pendingOperationCount: 3 })],
    ['syncing', input({ loopState: 'pushing' })],
    ['syncing', input({ loopState: 'pulling' })],
    ['offline', input({ isOffline: true })],
    ['attention', input({ rejected: [rejectedRow('SCOPE_VIOLATION')] })],
    [
      'attention',
      input({ state: state({ syncDisabled: true, syncDisabledReason: 'device_revoked' }) }),
    ],
  ])('renders `%s`', (expected, given) => {
    expect(syncChipState(given)).toBe(expected);
  });

  test('all five states are reachable — the mapping has no dead arm (T-14 denominator)', () => {
    const reached = new Set([
      syncChipState(input()),
      syncChipState(input({ pendingOperationCount: 1 })),
      syncChipState(input({ loopState: 'pulling' })),
      syncChipState(input({ isOffline: true })),
      syncChipState(input({ rejected: [rejectedRow('BAD_SIGNATURE')] })),
    ]);
    expect([...reached].sort()).toEqual(['attention', 'offline', 'pending', 'synced', 'syncing']);
  });

  test('attention beats syncing, offline and pending — a rejection is never hidden by a spinner', () => {
    const given = input({
      loopState: 'pushing',
      isOffline: true,
      pendingOperationCount: 5,
      rejected: [rejectedRow('UNKNOWN_TYPE')],
    });
    expect(syncChipState(given)).toBe('attention');
  });
});

// ── TASK 147: the headline is honest about pending media, in BOTH directions ──────────────────────
//
// The defect: with `pendingMediaCount: 3, pendingOperationCount: 0` the header title read
// `titleSynced` ("Semua Terkirim" / "All Sent") — because task 126 keyed the title on the media-blind
// `syncChipState` — while the media counter said "3 foto belum terkirim". A falsehood in the
// reassuring direction, in the largest text on the honesty screen.
//
// The fix must be honest BOTH ways: media pending is NOT `synced` (the bug) but NOT a problem either
// (media drains independently, FR-1138 — folding it into `pending`/`attention` is the mirror error).
// So the assertions below pin the state→KEY mapping (never the copy, repo rule), witness the chip and
// title together, and carry two positive controls so "always say photos-pending" would red.
describe('the headline is honest about pending media (task 147, FR-1138)', () => {
  const MEDIA_PENDING = input({ pendingMediaCount: 3, pendingOperationCount: 0 });

  test('THE DEFECT: ops sent + photos queued is NOT titled "All Sent"', () => {
    // The exact reproduced state. The title state — and the key it resolves — must move off `synced`.
    expect(syncTitleState(MEDIA_PENDING)).toBe('photosPending');
    expect(SYNC_TITLE_KEY[syncTitleState(MEDIA_PENDING)]).toBe('sync.status.titlePhotosPending');
    // The precise contradiction that shipped: the title must not be the "all sent" key here.
    expect(SYNC_TITLE_KEY[syncTitleState(MEDIA_PENDING)]).not.toBe(SYNC_TITLE_KEY.synced);
    // …and it is a distinct state, not `pending` folded in (which would claim unsent OPS).
    expect(syncTitleState(MEDIA_PENDING)).not.toBe('pending');
  });

  test('but it is NOT a problem — media drains on its own schedule (the mirror error avoided)', () => {
    expect(syncProblems(MEDIA_PENDING)).toEqual([]);
    expect(syncTitleState(MEDIA_PENDING)).not.toBe('attention');
    expect(reassurance(MEDIA_PENDING).kind).toBe('photosPending');
    expect(isOfflineButHealthy(input({ isOffline: true, pendingMediaCount: 3 }))).toBe(true);
  });

  test('CHIP + TITLE witnessed together — they AGREE nothing is wrong (task 144 item 3)', () => {
    // The chip shows that something waits and the title says what. They never DISAGREE about a
    // problem: neither reads `attention` here, and where a problem exists they read it together.
    expect(syncChipState(MEDIA_PENDING)).toBe('pending');
    expect(syncTitleState(MEDIA_PENDING)).toBe('photosPending');
    const rejected = input({ rejected: [rejectedRow('BAD_SIGNATURE')] });
    expect(syncChipState(rejected)).toBe('attention');
    expect(syncTitleState(rejected)).toBe('attention');
  });

  test('POSITIVE CONTROL 1 — a genuinely all-clear device (0 ops, 0 media) stays calm', () => {
    // Without this, the fix could be "photos-pending whenever media > 0 OR always": an empty device
    // must still read `synced`/`allSent` and raise no problem.
    const clear = input();
    expect(syncTitleState(clear)).toBe('synced');
    expect(SYNC_TITLE_KEY[syncTitleState(clear)]).toBe('sync.status.titleSynced');
    expect(syncChipState(clear)).toBe('synced');
    expect(reassurance(clear).kind).toBe('allSent');
    expect(syncProblems(clear)).toEqual([]);
  });

  test('POSITIVE CONTROL 2 — a device with pending OPS still reports what it already did', () => {
    // Without this, the fix could collapse every non-empty state into photos-pending. Pending ops
    // must still title `pending` and lead the answer with the op receipt (savedHere), media or not.
    const ops = input({ pendingOperationCount: 3, pendingMediaCount: 3 });
    expect(syncTitleState(ops)).toBe('pending');
    expect(SYNC_TITLE_KEY[syncTitleState(ops)]).toBe('sync.status.titlePending');
    expect(reassurance(ops)).toEqual({ kind: 'savedHere', pendingOperationCount: 3 });
  });

  test('offline WITH pending media stays `offline` — the offline title already covers it', () => {
    // Media cannot upload while offline; the calm offline title/answer is the honest state, not
    // photos-pending.
    const off = input({ isOffline: true, pendingMediaCount: 3 });
    expect(syncChipState(off)).toBe('offline');
    expect(syncTitleState(off)).toBe('offline');
  });

  test('DENOMINATOR: `syncTitleState` reaches every title state, no dead arm (T-14)', () => {
    const reached = new Set([
      syncTitleState(input()),
      syncTitleState(input({ pendingOperationCount: 1 })),
      syncTitleState(input({ pendingMediaCount: 1 })),
      syncTitleState(input({ loopState: 'pushing' })),
      syncTitleState(input({ isOffline: true })),
      syncTitleState(input({ loopState: 'backoff' })),
      syncTitleState(input({ rejected: [rejectedRow('BAD_SIGNATURE')] })),
      syncTitleState(
        input({
          rejected: [
            { ...rejectedRow('PERMISSION_DENIED'), rejectionReason: 'core.refusal.heldForOwner' },
          ],
        }),
      ),
    ]);
    expect([...reached].sort()).toEqual(Object.keys(SYNC_TITLE_KEY).sort());
    expect(reached.size).toBe(8);
  });
});

describe('manual sync (§8.4 item 3)', () => {
  test('ready by default', () => {
    expect(manualSync(input())).toEqual({ kind: 'ready' });
  });

  test('busy while the loop runs (design-system §3.1 `busy`)', () => {
    expect(manualSync(input({ manualSyncBusy: true }))).toEqual({ kind: 'busy' });
  });

  test('the last failure hides while a new attempt sends, so it never sits beside "Sedang mengirim"', () => {
    expect(manualSyncErrorShown(input({ manualSyncError: 'NETWORK' }))).toBe('NETWORK');
    for (const loopState of ['pushing', 'pulling'] as const) {
      expect(manualSyncErrorShown(input({ manualSyncError: 'NETWORK', loopState }))).toBeNull();
    }
    expect(
      manualSyncErrorShown(input({ manualSyncError: 'NETWORK', manualSyncBusy: true })),
    ).toBeNull();
    // Waiting to retry with work unsent, the failure is still the news; with none, the title is
    // "Belum terhubung ke server" and says it already.
    const waiting = { manualSyncError: 'NETWORK', loopState: 'backoff' } as const;
    expect(manualSyncErrorShown(input({ ...waiting, pendingOperationCount: 1 }))).toBe('NETWORK');
    expect(manualSyncErrorShown(input({ ...waiting, pendingOperationCount: 0 }))).toBeNull();
    expect(manualSyncErrorShown(input({ manualSyncError: 'NETWORK', isOffline: true }))).toBeNull();
    expect(manualSyncErrorShown(input({ manualSyncError: 'APP_UPDATE_REQUIRED' }))).toBeNull();
  });

  test('disabled WITH an explanation when the device is revoked', () => {
    const given = input({
      state: state({ syncDisabled: true, syncDisabledReason: 'device_revoked' }),
    });
    // A disabled button with no reason is how a user concludes the app is broken. `reasonCode` is a BARE
    // code the screen renders via `translateRejectionCode` (task 144 item 1 — no longer a full key).
    expect(manualSync(given)).toEqual({
      kind: 'disabled',
      reasonCode: 'DEVICE_REVOKED',
    });
  });

  test('revocation beats busy — a revoked device must not look like it is trying', () => {
    const given = input({
      manualSyncBusy: true,
      state: state({ syncDisabled: true, syncDisabledReason: 'device_revoked' }),
    });
    expect(manualSync(given).kind).toBe('disabled');
  });

  test('a phone the server forgot offers re-enrolment instead of a sync that cannot work', () => {
    const given = input({
      pendingOperationCount: 4,
      state: state({ syncDisabled: true, syncDisabledReason: 'device_unrecognised' }),
    });
    expect(syncProblems(given)).toEqual([{ kind: 'deviceUnrecognised' }]);
    expect(syncChipState(given)).toBe('attention');
    expect(manualSync(given)).toEqual({ kind: 'reenroll' });
  });

  test('a manual-sync failure is carried as inline text, never as a modal (§8.4 item 3)', () => {
    // The model surfaces the error as a string the screen renders next to the button. There is no
    // modal affordance in the type at all — backoff continues in the background regardless.
    // A BARE code (task 144 item 2), not a full catalog key — the screen resolves it via
    // `translateErrorCode`, which keys `core.errors.<code>`.
    const given = input({ manualSyncError: 'NETWORK' });
    expect(given.manualSyncError).toBe('NETWORK');
    // A failed manual sync is NOT a problem with the data: nothing was lost, and the loop retries.
    expect(syncProblems(given)).toEqual([]);
    expect(manualSync(given)).toEqual({ kind: 'ready' });
  });
});

describe('a change from a newer app', () => {
  test('asks for an app update, and only while the pull is waiting on it', () => {
    const waiting = input({ state: state({ lastSyncError: 'APP_UPDATE_REQUIRED' }) });
    expect(syncProblems(waiting)).toEqual([{ kind: 'appUpdateNeeded' }]);
    expect(syncChipState(waiting)).toBe('attention');
    // A network failure is not a version problem, and a successful pull clears the code.
    expect(syncProblems(input({ state: state({ lastSyncError: 'NETWORK' }) }))).toEqual([]);
    expect(syncProblems(input({ state: state({ lastSyncError: null }) }))).toEqual([]);
  });
});

describe('photos that failed', () => {
  const failed = (id: string) => ({
    mediaId: id,
    uploadStatus: 'failed' as const,
    progressPercent: null,
  });

  test('alone, are the title, and are not counted as waiting', () => {
    const given = input({ pendingMediaCount: 2, media: [failed('a'), failed('b')] });
    expect(syncTitle(given, 'phone')).toBe('2 foto gagal dikirim');
    expect(reassuranceMessage(given, 'phone')).toBe(t('sync.media.failedBodyPhone'));
    expect(photosWaiting(given)).toBe(0);
    expect(syncLead(given, true)).toBe('syncNow');
    expect(syncChipState(given)).toBe('pending');
  });

  test('beside changes that wait, leave the title to those', () => {
    const given = input({
      pendingOperationCount: 1,
      pendingMediaCount: 3,
      media: [failed('a')],
    });
    expect(syncTitle(given, 'phone')).toBe(t('sync.status.titlePending'));
    expect(photosWaiting(given)).toBe(2);
  });
});

describe('a clock that is off', () => {
  const HOUR = 3_600_000;
  /** The time, never split over two lines. */
  const clockText = (at: number): string => `jam\u00a0${formatTime(at)}`;

  test('is said while there is still internet, with about the right time', () => {
    const fast = input({
      state: state({ lastServerTime: NOW - 3 * HOUR, lastServerTimeReceivedAt: NOW }),
      now: NOW + 60_000,
    });
    expect(syncChipState(fast)).toBe('attention');
    expect(clockOff(fast)).toEqual({ fast: true, rightNow: NOW - 3 * HOUR + 60_000 });
    expect(reassuranceMessage(fast, 'phone')).toContain(clockText(NOW - 3 * HOUR + 60_000));
    expect(syncTitle(fast, 'phone')).toBe(t('sync.clock.titlePhone'));
  });

  test('the day is said too where the device has that wrong', () => {
    const behind = input({ now: NOW - 48 * HOUR });
    const day = formatShortDate(NOW, NOW - 48 * HOUR);
    expect(reassuranceMessage(behind, 'phone')).toContain(`${day},\u00a0${clockText(NOW)}`);
  });

  test('is said beside another problem, and a clock set right again is not', () => {
    const both = input({
      state: state({
        lastServerTime: NOW - 3 * HOUR,
        lastServerTimeReceivedAt: NOW,
        lastSyncError: 'APP_UPDATE_REQUIRED',
      }),
    });
    expect(problemWords(both, 'clockWrong', 'computer').body).toContain(clockText(NOW - 3 * HOUR));
    expect(syncTitle(both, 'computer')).toBe(t('sync.status.titleAttention'));
    expect(clockOff({ ...both, now: NOW - 3 * HOUR + 60_000 })).toBeNull();
    expect(clockOff(input({ now: NOW - 48 * HOUR }))).toEqual({ fast: false, rightNow: NOW });
  });
});

describe('rejected + quarantined surfacing (§8.4 items 4/5)', () => {
  test('the rejected section renders only when non-empty', () => {
    expect(showsRejectedSection(input())).toBe(false);
    expect(showsRejectedSection(input({ rejected: [rejectedRow('CHAIN_HALTED')] }))).toBe(true);
  });

  test('a row carries its code and its reason separately — the reason is never the message', () => {
    // The screen renders `translateRejectionCode(row.rejectionCode)` as the message (i18n owns the
    // `core.rejection.<CODE>` derivation AND the unknown-code fallback), and keeps `rejectionReason`
    // for the collapsed technical-details slot. That every code in 05 §8's closed set resolves in
    // BOTH catalogs is proven in rejection-keys.test.ts, against the real catalogs.
    const row = rejectedRow('BAD_SIGNATURE');
    expect(row.rejectionCode).toBe('BAD_SIGNATURE');
    expect(row.rejectionReason).toBe('detail');
  });

  test('quarantined ops are their own loud problem — held out of view, not applied', () => {
    const given = input({ quarantined: [{ opId: 'op-1', deviceId: 'device-2' }] });
    expect(syncProblems(given)).toContainEqual({ kind: 'quarantined', count: 1 });
    expect(syncChipState(given)).toBe('attention');
  });

  test('problems are ordered worst-first when several are true at once', () => {
    const given = input({
      state: state({ pushHalted: true, syncDisabled: true, syncDisabledReason: 'device_revoked' }),
      rejected: [rejectedRow('DEVICE_REVOKED')],
      quarantined: [{ opId: 'op-1', deviceId: 'device-2' }],
    });
    expect(syncProblems(given).map((p) => p.kind)).toEqual([
      'deviceRevoked',
      'pushHalted',
      'rejected',
      'quarantined',
    ]);
  });
});

describe('the media queue (§8.4 item 5)', () => {
  const row = (
    uploadStatus: MediaRow['uploadStatus'],
    progressPercent: number | null = null,
  ): MediaRow => ({ mediaId: `m-${uploadStatus}`, uploadStatus, progressPercent });

  test('`uploaded` rows drop off the queue', () => {
    const media = [row('pending'), row('uploaded', 100), row('failed')];
    expect(mediaQueue(input({ media })).map((r) => r.uploadStatus)).toEqual(['pending', 'failed']);
  });

  test('`uploading` carries progress', () => {
    expect(mediaQueue(input({ media: [row('uploading', 42)] }))[0]?.progressPercent).toBe(42);
  });

  test('a failed upload is not a data problem — the photo is on the device and retryable', () => {
    // A failed photo is an action ("Kirim ulang foto"), not an alarm.
    // It must not push the whole screen into `attention`, or a flaky hotspot would cry wolf daily.
    const given = input({ media: [row('failed')], pendingMediaCount: 1 });
    expect(syncProblems(given)).toEqual([]);
    expect(syncChipState(given)).not.toBe('attention');
  });
});

describe('a new device in its first sync', () => {
  const DAY = 86_400_000;
  const progress = {
    stage: 'history' as const,
    historyStart: NOW - 100 * DAY,
    reachedAt: NOW - 40 * DAY,
    serverTime: NOW,
  };

  test('percent is how far the applied history reaches toward the server clock', () => {
    expect(firstSyncPercent(progress)).toBe(60);
  });

  test('percent never claims completion and never goes out of range', () => {
    expect(firstSyncPercent({ ...progress, reachedAt: NOW })).toBe(99);
    expect(firstSyncPercent({ ...progress, reachedAt: NOW + DAY })).toBe(99);
    expect(firstSyncPercent({ ...progress, reachedAt: progress.historyStart - DAY })).toBe(0);
    expect(
      firstSyncPercent({ stage: 'history', historyStart: NOW, reachedAt: NOW, serverTime: NOW }),
    ).toBe(0);
  });

  test('a ready copy fills the bar in two halves and never claims completion', () => {
    expect(firstSyncPercent({ stage: 'preparing', percent: null })).toBe(0);
    expect(firstSyncPercent({ stage: 'preparing', percent: 99 })).toBe(49);
    expect(firstSyncPercent({ stage: 'installing', percent: 0 })).toBe(50);
    expect(firstSyncPercent({ stage: 'installing', percent: 100 })).toBe(99);
  });

  test('is named by what it is doing, and by what is missing once it stalls', () => {
    const neverSynced = state({ lastSuccessfulSyncAt: null });
    expect(syncTitle(input({ state: neverSynced, firstSync: progress }), 'phone')).toBe(
      t('sync.firstSync.title'),
    );
    const stalled = input({
      state: state({ lastSuccessfulSyncAt: null, lastSyncError: 'NETWORK' }),
      loopState: 'backoff',
    });
    expect(syncTitle(stalled, 'phone')).toBe(t('sync.firstSync.stalled'));
    expect(reassuranceMessage(stalled, 'phone')).toBe(t('sync.firstSync.stalledHint'));
  });

  test('a ready copy names the device that installs it, the PC as a computer', () => {
    const installing = { stage: 'installing', percent: 40 } as const;
    expect(firstSyncLines(installing, 'phone').progress).toContain('HP ini');
    expect(firstSyncLines(installing, 'computer').progress).toContain('komputer ini');
    expect(firstSyncLines(installing, 'computer').explain).not.toContain('komputer');
    const history = { stage: 'history', historyStart: 0, reachedAt: 1, serverTime: 2 } as const;
    expect(firstSyncLines(history, 'computer').explain).not.toContain('HP');
    expect(firstSyncLines({ stage: 'preparing', percent: 10 }, 'computer').progress).toBe(
      'Langkah 1/2 · Menyiapkan data',
    );
  });

  test('a device that has never synced has no last contact to report', () => {
    expect(lastContactLine(input({ state: state({ lastSuccessfulSyncAt: null }) }))).toBeNull();
    expect(lastContactLine(input())).toMatch(/^Terakhir terhubung /);
  });

  test('a real problem still outranks it', () => {
    const given = input({
      state: state({ lastSuccessfulSyncAt: null }),
      firstSync: progress,
      rejected: [rejectedRow('SCHEMA_INVALID')],
    });
    expect(syncTitle(given, 'phone')).toBe(t('sync.rejected.pageTitle'));
  });
});

describe('one problem is the page itself, several are listed under it', () => {
  const cases = [
    [{ state: state({ syncDisabled: true, syncDisabledReason: 'device_unrecognised' }) }],
    [{ state: state({ pushHalted: true }) }],
    [{ rejected: [rejectedRow('BAD_SIGNATURE')] }],
    [{ quarantined: [{ opId: 'op-1', deviceId: 'device-2' }] }],
    [{ state: state({ lastSyncError: 'APP_UPDATE_REQUIRED' }) }],
  ] as const satisfies readonly (readonly [Partial<SyncStatusInput>])[];

  test.each(cases)('the title and the line under it name it (%#)', (over) => {
    for (const device of ['phone', 'computer'] as const) {
      const given = input(over);
      const words = problemWords(given, soleProblem(given)!, device);
      expect(syncTitle(given, device)).toBe(words.title);
      expect(reassuranceMessage(given, device)).toBe(words.body);
    }
  });

  test('two at once point to the list', () => {
    const given = input({
      state: state({ pushHalted: true }),
      rejected: [rejectedRow('BAD_SIGNATURE')],
    });
    expect(soleProblem(given)).toBeNull();
    expect(syncTitle(given, 'phone')).toBe(t('sync.status.titleAttention'));
    expect(reassuranceMessage(given, 'phone')).toBe(t('sync.status.attentionReassurance'));
  });

  test('a device whose sending stopped for good does not lead with sending', () => {
    const given = input({ state: state({ pushHalted: true }), pendingOperationCount: 5 });
    expect(syncLead(given, true)).toBe('none');
  });
});

describe('the one filled action on Status data (design guide §2)', () => {
  test('nothing waiting: nothing leads, "Sinkronkan sekarang" stays a quiet link', () => {
    expect(syncLead(input(), true)).toBe('none');
  });

  test('work waiting to go up: sending leads', () => {
    expect(syncLead(input({ pendingOperationCount: 2 }), true)).toBe('syncNow');
    expect(syncLead(input({ pendingMediaCount: 1 }), true)).toBe('syncNow');
  });

  test('offline with work waiting: nothing leads, the loop sends once the connection is back', () => {
    expect(syncLead(input({ isOffline: true, pendingOperationCount: 2 }), true)).toBe('none');
    expect(manualSync(input({ isOffline: true, pendingOperationCount: 2 }))).toEqual({
      kind: 'ready',
    });
  });

  test('refused changes: checking them leads, even with work waiting', () => {
    const refused = [rejectedRow('RULE_VIOLATED')];
    expect(syncLead(input({ rejected: refused }), true)).toBe('markHandled');
    expect(syncLead(input({ rejected: refused, pendingOperationCount: 3 }), true)).toBe(
      'markHandled',
    );
    // Where the screen cannot mark them, sending is all that is left to lead.
    expect(syncLead(input({ rejected: refused, pendingOperationCount: 3 }), false)).toBe('syncNow');
  });

  test('work held for the owner does not lead: the owner decides it', () => {
    const held = [
      { ...rejectedRow('PERMISSION_DENIED'), rejectionReason: 'core.refusal.heldForOwner' },
    ];
    expect(syncLead(input({ rejected: held }), true)).toBe('none');
    expect(reassurance(input({ rejected: held }))).toEqual({ kind: 'heldForOwner' });
  });

  test('a forgotten device leads with registering again, before anything else', () => {
    const given = input({
      state: state({ syncDisabled: true, syncDisabledReason: 'device_unrecognised' }),
      rejected: [rejectedRow('RULE_VIOLATED')],
    });
    expect(manualSync(given)).toEqual({ kind: 'reenroll' });
    expect(syncLead(given, true)).toBe('reenroll');
  });

  test('a revoked device keeps its disabled button and its reason', () => {
    const given = input({
      state: state({ syncDisabled: true, syncDisabledReason: 'device_revoked' }),
    });
    expect(syncLead(given, true)).toBe('syncNow');
  });
});

describe('a device that does not get through never says everything is synced', () => {
  const neverSynced = state({ lastSuccessfulSyncAt: null });

  test('waiting to try again with nothing to send: not connected, in the chip and in words', () => {
    const given = input({ loopState: 'backoff' });
    expect(syncChipState(given)).toBe('offline');
    expect(syncTitleState(given)).toBe('unreached');
    expect(reassurance(given)).toEqual({ kind: 'unreached' });
    // Photos still waiting do not turn it into "changes are synced" either.
    expect(reassurance({ ...given, pendingMediaCount: 2 })).toEqual({ kind: 'unreached' });
  });

  test('work that waits is still counted, and a real problem still leads', () => {
    expect(syncChipState(input({ loopState: 'backoff', pendingOperationCount: 2 }))).toBe(
      'pending',
    );
    expect(
      syncChipState(input({ loopState: 'backoff', rejected: [rejectedRow('SCOPE_VIOLATION')] })),
    ).toBe('attention');
  });

  test('never synced: its first sync is under way, or not getting through', () => {
    const starting = input({ state: neverSynced });
    expect(syncChipState(starting)).toBe('syncing');
    expect(reassurance(starting)).toEqual({ kind: 'syncing' });
    const failing = input({
      state: state({ lastSuccessfulSyncAt: null, lastSyncError: 'NETWORK' }),
      loopState: 'backoff',
    });
    expect(syncTitleState(failing)).toBe('unreached');
    // What it made itself meanwhile does not lead: the store's data never came.
    const working = { ...failing, pendingOperationCount: 3 };
    expect(syncTitleState(working)).toBe('unreached');
    expect(reassurance(working)).toEqual({ kind: 'unreached' });
    // Once it has synced, unsent work is what leads.
    const synced = input({
      state: state({ lastSyncError: 'NETWORK' }),
      loopState: 'backoff',
      pendingOperationCount: 3,
    });
    expect(syncTitleState(synced)).toBe('pending');
    expect(reassurance(synced)).toEqual({ kind: 'savedHere', pendingOperationCount: 3 });
  });

  test('its data is stalled from the first failure until progress comes', () => {
    const failed = state({ lastSuccessfulSyncAt: null, lastSyncError: 'NETWORK' });
    expect(dataStalled(input({ state: neverSynced, loopState: 'pulling' }))).toBe(false);
    expect(dataStalled(input({ state: failed, loopState: 'backoff' }))).toBe(true);
    // The next try alone does not bring the spinner back; its first batch does.
    expect(dataStalled(input({ state: failed, loopState: 'pulling' }))).toBe(true);
    expect(
      dataStalled(
        input({
          state: failed,
          loopState: 'pulling',
          firstSync: { stage: 'preparing', percent: 10 },
        }),
      ),
    ).toBe(false);
    expect(dataStalled(input({ state: state({ lastSyncError: 'NETWORK' }) }))).toBe(false);
  });
});

describe("lists wait for a new device's first sync instead of saying they are empty", () => {
  test('never synced and online: the data is on its way', () => {
    expect(dataArriving(input({ state: state({ lastSuccessfulSyncAt: null }) }))).toBe(true);
  });

  test('synced once: an empty list is real', () => {
    expect(dataArriving(input())).toBe(false);
  });

  test('offline or stopped before the first sync: nothing is coming, so empty may say so', () => {
    expect(
      dataArriving(input({ state: state({ lastSuccessfulSyncAt: null }), isOffline: true })),
    ).toBe(false);
    expect(
      dataArriving(
        input({
          state: state({
            lastSuccessfulSyncAt: null,
            syncDisabled: true,
            syncDisabledReason: 'device_revoked',
          }),
        }),
      ),
    ).toBe(false);
  });
});
