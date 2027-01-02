// SyncStatusScreen disables "Sync now" when the device is revoked (design-system §8.4 item 3) — this
// file mounts the real screen to prove `manualSync`'s verdict reaches the button's `disabled` prop.
//
// ── WHY THIS FILE EXISTS (task 69) ──────────────────────────────────────────────────────────────
// `model.test.ts` covers `manualSync(input)` — it can prove the FUNCTION returns `disabled` for a
// revoked device. It cannot prove `SyncStatusScreen` performs the composition it assumes:
// `<Button … disabled={sync.kind === 'disabled'}>`. Break that one prop and a revoked device shows a
// live "Sync now" button that can never do anything — the app looks broken rather than blocked, on a
// screen whose whole job (model.ts's thesis) is to be the app's honesty surface — while every model
// assertion stays green because nothing renders the screen.
//
// The assertion reads the button's public `disabled` prop, never its label — T-4. This mirrors
// `EnrollmentScreen.test.tsx`'s `enroll-bind` disabled check.
import { APP_UPDATE_REQUIRED_ERROR_CODE, type SyncLoopState, type SyncState } from '@bolusi/core';
import {
  formatDate,
  formatRelative,
  getI18nInstance,
  t,
  translateRejectionCode,
} from '@bolusi/i18n';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { REJECTED_SHOWN, SyncStatusScreen } from './SyncStatusScreen.js';
import {
  manualSync,
  SYNC_TITLE_KEY,
  syncChipState,
  syncTitleState,
  type RejectedOpRow,
  type SyncStatusInput,
  type SyncTitleState,
} from '@bolusi/device/models/sync-status/model';

const NOW = 1_700_000_000_000;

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

function renderSync(over: Partial<SyncStatusInput> = {}) {
  return render(
    <SyncStatusScreen
      input={input(over)}
      currentUser={{ id: 'user-1', initials: 'PO' }}
      onBack={vi.fn()}
      onSyncNow={vi.fn()}
      onOpenRejected={vi.fn()}
      onRetryMedia={vi.fn()}
      onOpenSwitcher={vi.fn()}
      onReenroll={vi.fn()}
      expandedRejectedOpId={null}
    />,
  );
}

const REVOKED = { syncDisabled: true, syncDisabledReason: 'device_revoked' as const };

const REJECTED: readonly RejectedOpRow[] = [
  {
    opId: 'op-1',
    type: 'notes.create',
    at: NOW - 60_000,
    rejectionCode: 'BAD_SIGNATURE',
    rejectionReason: null,
    subject: null,
  },
];

// The header is a neutral "Status data"; the state itself is the page's headline.
const TITLE_NODE = 'sync-headline';

function titleOf(over: Partial<SyncStatusInput>): string {
  return textsIn(renderSync(over).get(TITLE_NODE)).join('');
}

describe('the "Sync now" button is wired to manualSync`s verdict (design-system §8.4 item 3)', () => {
  test('a revoked device disables the button — a dead loop must not offer a live control', () => {
    const revokedInput = input({ state: state(REVOKED) });
    // T-14b: pin the fixture against the model, so a change to `manualSync` cannot leave this test
    // rendering a `ready` button while claiming to test the disabled one.
    expect(manualSync(revokedInput).kind).toBe('disabled');

    const screen = renderSync({ state: state(REVOKED) });
    expect(screen.get('sync-now').props['disabled']).toBe(true);
  });

  test('POSITIVE CONTROL: a healthy device leaves the button ENABLED — disabled is driven by state', () => {
    // Without this, the test above would pass on a screen that disabled the button unconditionally,
    // an app that can never manually sync. Offline is deliberately still ENABLED (model.ts): pressing
    // it is how a user finds out the connection is back.
    expect(manualSync(input()).kind).toBe('ready');

    const screen = renderSync();
    expect(screen.get('sync-now').props['disabled']).toBe(false);
  });
});

// ── TASK 126: the header title is the STATE, not a constant ───────────────────────────────────────
//
// The defect: `title={t('sync.rejected.title')}` for EVERY state. A fully-synced device was headed
// "Perubahan Ditolak" / "Rejected Changes" over a body reading "Semua perubahan terkirim" — the
// screen contradicting itself in its largest text, on the one surface a shop owner opens to find out
// whether their work is safe.
//
// WHAT IS GUARDED, AND WHY IT IS THE MAPPING RATHER THAN THE COPY. Asserting the title string would
// be asserting UI copy (T-4, repo rule) and would go red on a copyedit while staying green on the
// actual defect. So each case DRIVES a state through `syncTitleState` and asserts the title the screen
// rendered is the one `SYNC_TITLE_KEY` names for that state — a KEY identity, resolved through the
// real shipping catalog. Two controls keep that from passing vacuously: the fixtures must cover
// every `SyncTitleState` (denominator), and the comparison instrument must be shown to detect
// SAMENESS (oracle), or "all titles are distinct" would be green against any implementation.
//
// task 147 added `photosPending` — the title state the media-blind chip cannot carry (ops sent,
// photos still queued). It is driven through `syncTitleState`, not `syncChipState`, because the two
// deliberately diverge there (the chip stays `synced`); that divergence is witnessed on its own below.

/** Each `SyncTitleState`, DRIVEN through the model — never asserted flat. `photosPending` is task 147. */
const STATE_FIXTURES = [
  ['synced', {}],
  ['pending', { pendingOperationCount: 3 }],
  ['photosPending', { pendingMediaCount: 3 }],
  ['syncing', { loopState: 'pushing' }],
  ['offline', { isOffline: true }],
  ['unreached', { loopState: 'backoff' }],
  ['attention', { rejected: REJECTED }],
  [
    'heldForOwner',
    { rejected: [{ ...REJECTED[0]!, rejectionReason: 'core.refusal.heldForOwner' }] },
  ],
] as const satisfies readonly (readonly [SyncTitleState, Partial<SyncStatusInput>])[];

describe('the header title states the actual sync state (task 126/147, design-system §8.1/§8.4)', () => {
  test.each(STATE_FIXTURES)('`%s` renders its own title key', (expected, over) => {
    // T-14b: pin the fixture against the model first, so this case cannot silently be testing a
    // different state than the one it is named for.
    expect(syncTitleState(input(over))).toBe(expected);
    // One thing wrong is named itself, not "something needs a look".
    expect(titleOf(over)).toBe(
      t(expected === 'attention' ? 'sync.rejected.pageTitle' : SYNC_TITLE_KEY[expected]),
    );
  });

  test('every state resolves a DISTINCT title — one hardcoded title for all of them reds here', () => {
    const titles = STATE_FIXTURES.map(([, over]) => titleOf(over));
    expect(new Set(titles).size).toBe(STATE_FIXTURES.length);
  });

  test('DENOMINATOR: the fixtures cover every title state the map can be asked for (T-14)', () => {
    // Without this, dropping fixtures to a single row would leave "all distinct" trivially true.
    const covered = STATE_FIXTURES.map(([kind]) => kind);
    expect([...covered].sort()).toEqual(Object.keys(SYNC_TITLE_KEY).sort());
    expect(covered).toHaveLength(8);
  });

  test('POSITIVE CONTROL: the instrument detects SAMENESS, so distinctness is a real finding', () => {
    // T-13 (interrogate the oracle). If `titleOf` returned something unique per call — a node
    // identity, a fresh object, an empty string that `Set` happened to split — the distinctness test
    // above would pass against a screen that hardcodes one title. Two renders of the SAME state must
    // collapse to ONE entry, and two states known to differ must not.
    expect(new Set([titleOf({}), titleOf({})]).size).toBe(1);
    expect(new Set([titleOf({}), titleOf({ isOffline: true })]).size).toBe(2);
  });

  test('no state is titled with the rejected-SECTION header — the regression itself', () => {
    const sectionHeader = t('sync.rejected.title', { count: 1 });
    for (const [kind, over] of STATE_FIXTURES) {
      expect(titleOf(over), `${kind} is titled with the rejected-section header`).not.toBe(
        sectionHeader,
      );
    }
  });

  test('`sync.rejected.title` still heads the rejected SECTION, and only when it renders', () => {
    // The fix must not have made the phrase disappear: §8.4 item 4 keeps it as the section header.
    // Reading the section subtree (not the whole screen) is what proves it moved rather than went.
    const attention = renderSync({ rejected: REJECTED });
    expect(textsIn(attention.get('sync-rejected-section'))).toContain(
      t('sync.rejected.title', { count: REJECTED.length }),
    );
    expect(renderSync({}).query('sync-rejected-section')).toBeNull();
  });

  test('work held for the owner is listed apart, never as refused or as a problem', () => {
    const held: RejectedOpRow = {
      ...REJECTED[0]!,
      opId: 'op-held',
      rejectionCode: 'PERMISSION_DENIED',
      rejectionReason: 'core.refusal.heldForOwner',
    };
    const screen = renderSync({ rejected: [held] });
    expect(screen.query('sync-rejected-section')).toBeNull();
    expect(textsIn(screen.get('sync-held-section'))).toContain(t('sync.held.title', { count: 1 }));
    // The reason is said once above the list; the row names which change it was.
    expect(textsIn(screen.get('sync-held-section'))).toContain(t('sync.held.explain'));
    expect(textsIn(screen.get('sync-held-section'))).not.toContain(t('core.refusal.heldForOwner'));
    // Nothing went wrong on this phone, but the rest of the store does not see it yet: the headline
    // names the wait, calmly, never "Semua sudah disinkronkan".
    expect(titleOf({ rejected: [held] })).toBe(t('sync.status.titleHeldForOwner'));
    expect(textsIn(screen.get('sync-reassurance-text')).join('')).toBe(
      t('sync.status.heldForOwner'),
    );
    // Beside a real refusal, each sits in its own section, each counted alone.
    const both = renderSync({ rejected: [...REJECTED, held] });
    expect(textsIn(both.get('sync-rejected-section'))).toContain(
      t('sync.rejected.title', { count: 1 }),
    );
    expect(both.query('sync-held-section')).not.toBeNull();
  });
});

// ── TASK 147: the CHIP and the TITLE, witnessed together in the rendered screen ───────────────────
//
// task 144 item 3 observed that nothing asserts the CHIP's rendered state — only the title — so "the
// chip and the title are one verdict" was by-construction but unobserved. This reads the SyncChip's
// per-state icon testID (`ui.syncChip.icon.<state>`, SyncChip.tsx) AND the title together, on the one
// state where the title says more (ops sent, photos queued): the chip shows that something waits, the
// title that it is photos, and NEITHER claims "All Sent" over the pending-photos counter.
describe('the chip and title are witnessed together on the pending-media screen (task 147)', () => {
  /** Which SyncChip icon actually rendered — the ambient verdict, read the way task 144 asked for. */
  function renderedChip(over: Partial<SyncStatusInput>) {
    const screen = renderSync(over);
    const states = ['synced', 'pending', 'syncing', 'offline', 'attention'] as const;
    return states.filter((s) => screen.query(`ui.syncChip.icon.${s}`) !== null);
  }

  test('ops sent + 3 photos queued: chip renders `pending`, title is photos-pending, never "All Sent"', () => {
    const over = { pendingMediaCount: 3, pendingOperationCount: 0 };
    // Pin the fixtures against the model (T-14b) so this cannot drift to a different state silently.
    expect(syncChipState(input(over))).toBe('pending');
    expect(syncTitleState(input(over))).toBe('photosPending');

    // The RENDERED chip is exactly one icon, with no count: no change waits.
    expect(renderedChip(over)).toEqual(['pending']);
    expect(renderSync(over).query('ui.syncChip.count')).toBeNull();

    // The RENDERED title is the photos-pending key, and specifically NOT the "All Sent" key that
    // shipped over these same three pending photos. Compared as KEYS via the real catalog (not copy).
    expect(titleOf(over)).toBe(t(SYNC_TITLE_KEY.photosPending));
    expect(titleOf(over)).not.toBe(t(SYNC_TITLE_KEY.synced));

    // The counter that contradicted the old headline is still on screen, still counting the photos —
    // the headline now agrees with it instead of denying it.
    const screen = renderSync(over);
    expect(textsIn(screen.get('sync-counter-media')).join(' ')).toContain('3');
  });

  test('POSITIVE CONTROL: an all-clear device renders the `synced` chip AND the "All Sent" title', () => {
    // The chip witness must be able to SHOW `synced`+titleSynced, or the assertion above proves nothing
    // about divergence. Here chip and title agree on the genuinely-synced verdict.
    expect(renderedChip({})).toEqual(['synced']);
    expect(titleOf({})).toBe(t(SYNC_TITLE_KEY.synced));
  });

  test('POSITIVE CONTROL: pending OPS render the `pending` chip AND the pending title', () => {
    const over = { pendingOperationCount: 3 };
    expect(renderedChip(over)).toEqual(['pending']);
    expect(titleOf(over)).toBe(t(SYNC_TITLE_KEY.pending));
  });

  test('a manual-sync error renders the ACTUAL code, not a hardcoded NETWORK (task 144 item 2)', () => {
    // The mandated positive control: two DIFFERENT failure codes must render DIFFERENT text, or the
    // screen is ignoring the code (the pre-fix hardcode showed NETWORK for every failure). We compare
    // the two real renders (T-4) rather than assert copy. Reverting to `t('core.errors.NETWORK')` makes
    // both identical and reds the `not.toBe`; dropping the raw-code line reds the code-shown assertion.
    const networkMsg = textsIn(
      renderSync({ manualSyncError: 'NETWORK' }).get('sync-manual-error'),
    ).join('');
    const authMsg = textsIn(
      renderSync({ manualSyncError: 'AUTH_TOKEN_INVALID' }).get('sync-manual-error'),
    ).join('');
    expect(networkMsg).not.toBe(authMsg);

    // The raw code is shown for support (§5 Error state) — a shop owner has something to quote.
    expect(
      textsIn(
        renderSync({ manualSyncError: 'AUTH_TOKEN_INVALID' }).get('sync-manual-error-code'),
      ).join(''),
    ).toBe('AUTH_TOKEN_INVALID');
    // A plain connection problem has nothing to quote, so no bare "NETWORK" sits under the message.
    expect(renderSync({ manualSyncError: 'NETWORK' }).query('sync-manual-error-code')).toBeNull();

    // …and the whole block is absent when the last manual sync did not fail.
    expect(renderSync().query('sync-manual-error')).toBeNull();
  });

  test('a rule refusal reads as its own reason, with what the change was about', () => {
    const refused: RejectedOpRow = {
      opId: 'op-rule',
      type: 'platform.user_locale_changed',
      at: NOW - 60_000,
      rejectionCode: 'RULE_VIOLATED',
      rejectionReason: 'platform.refusal.notYourPreference',
      subject: 'Andi Pratama',
    };
    const row = textsIn(renderSync({ rejected: [refused] }).get('sync-rejected-op-rule')).join('');
    expect(row).toContain(t('platform.refusal.notYourPreference'));
    expect(row).not.toContain(t('core.rejection.RULE_VIOLATED'));
    expect(row).toContain('Andi Pratama');
  });

  test('the disabled-reason renders the MODELs reason code, not a screen literal (task 144 item 1)', () => {
    // The decoy this kills: the screen hardcoded `DEVICE_REVOKED`, so `manualSync`'s reasonCode had zero
    // consumers and a sound model test guarded a value nothing rendered. Now the screen reads it — pin
    // the render to the model's code (T-14b). Breaking the screen to a DIFFERENT code reds this.
    const sync = manualSync(input({ state: state(REVOKED) }));
    expect(sync.kind).toBe('disabled');
    const reasonCode = sync.kind === 'disabled' ? sync.reasonCode : '';
    const screen = renderSync({ state: state(REVOKED) });
    expect(textsIn(screen.get('sync-disabled-reason')).join('')).toBe(
      translateRejectionCode(reasonCode),
    );
  });

  test('the attention reassurance is DISTINCT from the rejected banner — not the same line twice (task 144 item 3)', () => {
    // The decoy this fixes: `REASSURANCE_KEY.attention` was `sync.rejected.banner`, so the tier-1
    // reassurance and the banner rendered the SAME string ~40px apart. The reassurance answers "is my
    // work safe?"; the banner says "tap to view". Compare the real render to the banner's own text —
    // reverting the key back to the banner reds this `not.toBe`.
    const attention = renderSync({ rejected: REJECTED });
    const reassuranceText = textsIn(attention.get('sync-reassurance-text')).join('');
    expect(reassuranceText).not.toBe(t('sync.rejected.banner', { count: REJECTED.length }));
    expect(reassuranceText.length).toBeGreaterThan(0); // still says something reassuring
  });

  test('only what is waiting is counted: a zero counter is left out', () => {
    const both = renderSync({ pendingOperationCount: 3, pendingMediaCount: 2 });
    expect(textsIn(both.get('sync-counter-ops')).join(' ')).toContain('3');
    expect(textsIn(both.get('sync-counter-media')).join(' ')).toContain('2');
    const opsOnly = renderSync({ pendingOperationCount: 3 });
    expect(opsOnly.query('sync-counter-media')).toBeNull();
    // Nothing waiting: no counters box at all, the headline already says everything was sent.
    expect(renderSync({}).query('sync-counters')).toBeNull();
  });
});

// ── TASK 129 ITEM 5: the rejected row names WHICH change was rejected ──────────────────────────────
//
// The rejection code ("BAD_SIGNATURE") names the server's verdict; alone it cannot tell a shop owner
// which of their changes it landed on. Item 5 adds the op-type to the row's secondary line
// (`sync.rejected.opMeta` = "{opType} · {time}"), resolved through `translateOpType` — the label
// comes from the catalog owning the op type's namespace (07-i18n §4.4, D28), never a table on the
// screen. (It read "MODULE-PROVIDED" until D28; that rule left `auth` and `platform` with nowhere to
// put a label, which is task 212.) This render guard proves the wire: two
// rows with the SAME code and SAME timestamp, differing only in op type, must render DIFFERENT
// secondary lines. A time-only line (the pre-item-5 render) makes them identical and reds the test.
describe('the rejected row names which change was rejected, not only when (task 129 item 5)', () => {
  // A synthetic `demo` module label stands in so the guard does not depend on whether the notes
  // catalog happens to be registered in this harness — translateOpType resolves any registered module.
  const registerDemoOpLabel = () =>
    getI18nInstance().addResourceBundle(
      'id',
      'translation',
      { demo: { opType: { thingDone: 'Hal terjadi' } } },
      true,
      true,
    );

  const OP_META_ROWS: readonly RejectedOpRow[] = [
    {
      opId: 'op-known',
      type: 'demo.thing_done',
      at: NOW - 60_000,
      rejectionCode: 'BAD_SIGNATURE',
      rejectionReason: null,
      subject: null,
    },
    {
      opId: 'op-unknown',
      type: 'demo.never_registered',
      at: NOW - 60_000,
      rejectionCode: 'BAD_SIGNATURE',
      rejectionReason: null,
      subject: null,
    },
  ];

  test('two rows, same code + same time, different op type → different secondary lines', () => {
    registerDemoOpLabel();
    const screen = renderSync({ rejected: OP_META_ROWS });

    const knownRow = textsIn(screen.get('sync-rejected-op-known')).join('');
    const unknownRow = textsIn(screen.get('sync-rejected-op-unknown')).join('');

    // Same rejection code + same timestamp: the op-type label is the ONLY thing that can differ, so a
    // time-only secondary line (the render before item 5) collapses these to equal and reds this.
    expect(knownRow).not.toBe(unknownRow);

    // The known row carries the module's resolved label; the unknown one degrades to the fallback and
    // never leaks the raw `demo.never_registered` id.
    expect(knownRow).toContain('Hal terjadi');
    expect(unknownRow).toContain(t('core.opType.unknown'));
    expect(unknownRow).not.toContain('never_registered');

    // The op type is ADDED to the meta line, not swapped for the time — both rows still carry when.
    const when = formatRelative(NOW - (NOW - 60_000));
    expect(knownRow).toContain(when);
    expect(unknownRow).toContain(when);
  });
});

describe('the refused-changes banner is not repeated on the screen it points to', () => {
  test('rejected changes show the section, not the banner', () => {
    const screen = renderSync({ rejected: REJECTED });
    expect(screen.query('sync-rejected-section')).not.toBeNull();
    expect(screen.query('sync-banner')).toBeNull();
  });
});

describe('a new device in its first sync', () => {
  const DAY = 86_400_000;
  const firstSync = {
    stage: 'history' as const,
    historyStart: NOW - 100 * DAY,
    reachedAt: NOW - 40 * DAY,
    serverTime: NOW,
  };
  const setup = { state: state({ lastSuccessfulSyncAt: null }), loopState: 'pulling' as const };

  test('shows how far setup has come, in the card, headline and header chip', () => {
    const screen = renderSync({ ...setup, firstSync });
    expect(textsIn(screen.get('sync-first-sync-progress')).join('')).toBe(
      t('sync.firstSync.progress', { date: formatDate(NOW - 40 * DAY), percent: 60 }),
    );
    expect(titleOf({ ...setup, firstSync })).toBe(t('sync.firstSync.title'));
    expect(textsIn(screen.get('ui.syncChip.progress')).join('')).toBe('60%');
  });

  test('a ready copy shows its step, and says nothing downloads while the server assembles it', () => {
    const preparing = renderSync({ ...setup, firstSync: { stage: 'preparing', percent: 40 } });
    expect(textsIn(preparing.get('sync-first-sync')).join('')).toContain(
      t('sync.firstSync.preparing') + t('sync.firstSync.explainPreparing'),
    );
    expect(textsIn(preparing.get('ui.syncChip.progress')).join('')).toBe('20%');
    const installing = renderSync({ ...setup, firstSync: { stage: 'installing', percent: 40 } });
    expect(textsIn(installing.get('sync-first-sync')).join('')).toContain(
      t('sync.firstSync.installing') + t('sync.firstSync.explainInstalling'),
    );
    expect(textsIn(installing.get('ui.syncChip.progress')).join('')).toBe('70%');
  });

  test('a device that has synced shows none of it', () => {
    const screen = renderSync({ loopState: 'pulling' });
    expect(screen.query('sync-first-sync')).toBeNull();
    expect(screen.query('ui.syncChip.progress')).toBeNull();
  });
});

describe('a long refused list can be read to the end', () => {
  const many: readonly RejectedOpRow[] = Array.from({ length: REJECTED_SHOWN * 2 + 3 }, (_, i) => ({
    ...REJECTED[0]!,
    opId: `op-many-${i}`,
  }));
  const rows = (screen: ReturnType<typeof renderSync>) =>
    many.filter((row) => screen.query(`sync-rejected-${row.opId}`) !== null).length;

  test('"show more" adds a page at a time and disappears once all are shown', () => {
    const screen = renderSync({ rejected: many });
    expect(rows(screen)).toBe(REJECTED_SHOWN);
    expect(textsIn(screen.get('sync-rejected-more'))).toContain(
      t('sync.rejected.more', { count: REJECTED_SHOWN }),
    );
    fire(screen.get('sync-rejected-more'), 'onPress');
    expect(rows(screen)).toBe(REJECTED_SHOWN * 2);
    expect(textsIn(screen.get('sync-rejected-more'))).toContain(
      t('sync.rejected.more', { count: 3 }),
    );
    fire(screen.get('sync-rejected-more'), 'onPress');
    expect(rows(screen)).toBe(many.length);
    expect(screen.query('sync-rejected-more')).toBeNull();
  });

  test('"Tandai sudah dicek" marks the rows listed, never one still behind "show more"', () => {
    const onMarkRejectedHandled = vi.fn();
    const screen = render(
      <SyncStatusScreen
        input={input({ rejected: many })}
        currentUser={{ id: 'user-1', initials: 'PO' }}
        onBack={vi.fn()}
        onSyncNow={vi.fn()}
        onOpenRejected={vi.fn()}
        onRetryMedia={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onReenroll={vi.fn()}
        onMarkRejectedHandled={onMarkRejectedHandled}
        expandedRejectedOpId={null}
      />,
    );
    fire(screen.get('sync-rejected-handled'), 'onPress');
    expect(onMarkRejectedHandled).toHaveBeenCalledWith(
      many.slice(0, REJECTED_SHOWN).map((row) => row.opId),
    );
  });
});

describe('a phone the server no longer recognises', () => {
  test('says so and offers re-enrolment as the one action', () => {
    const onReenroll = vi.fn();
    const screen = render(
      <SyncStatusScreen
        input={input({
          pendingOperationCount: 3,
          state: {
            ...input().state,
            syncDisabled: true,
            syncDisabledReason: 'device_unrecognised',
          },
        })}
        currentUser={{ id: 'user-1', initials: 'PO' }}
        onBack={vi.fn()}
        onSyncNow={vi.fn()}
        onOpenRejected={vi.fn()}
        onRetryMedia={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onReenroll={onReenroll}
        expandedRejectedOpId={null}
      />,
    );
    expect(textsIn(screen.get(TITLE_NODE)).join('')).toBe(t('auth.unrecognised.title'));
    expect(screen.query('sync-now')).toBeNull();
    fire(screen.get('sync-reenroll'), 'onPress');
    expect(onReenroll).toHaveBeenCalledTimes(1);
  });

  test('does not offer to resend photos, which only re-enrolment can unblock', () => {
    const failed = [{ mediaId: 'm-1', uploadStatus: 'failed' as const, progressPercent: null }];
    const forgotten = renderSync({
      media: failed,
      state: { ...input().state, syncDisabled: true, syncDisabledReason: 'device_unrecognised' },
    });
    expect(forgotten.query('sync-media-section')).toBeNull();
    // Control: on a phone the server knows, the same failed photo offers a resend.
    expect(renderSync({ media: failed }).query('sync-media-section')).not.toBeNull();
  });

  test('is absent on a healthy phone', () => {
    const screen = renderSync();
    expect(textsIn(screen.get(TITLE_NODE)).join('')).not.toBe(t('auth.unrecognised.title'));
    expect(screen.query('sync-reenroll')).toBeNull();
  });
});

describe('a change from a newer app holds the pull', () => {
  const waiting = { state: state({ lastSyncError: APP_UPDATE_REQUIRED_ERROR_CODE }) };
  const renderWaiting = (onCheckForUpdate?: () => Promise<'restarting' | 'none'>) =>
    render(
      <SyncStatusScreen
        input={input(waiting)}
        currentUser={{ id: 'user-1', initials: 'PO' }}
        onBack={vi.fn()}
        onSyncNow={vi.fn()}
        onOpenRejected={vi.fn()}
        onRetryMedia={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onReenroll={vi.fn()}
        onCheckForUpdate={onCheckForUpdate}
        expandedRejectedOpId={null}
      />,
    );
  const settle = () => act(() => Promise.resolve());

  test('offers to check for the update, and says when there is none yet', async () => {
    const check = vi.fn(() => Promise.resolve('none' as const));
    const screen = renderWaiting(check);
    expect(textsIn(screen.get(TITLE_NODE)).join('')).toBe(t('sync.updateNeeded.title'));
    fire(screen.get('sync-update-check'), 'onPress');
    expect(screen.get('sync-update-check').props['disabled']).toBe(true);
    await settle();
    expect(check).toHaveBeenCalledOnce();
    expect(textsIn(screen.get('sync-update-result'))).toContain(t('sync.updateNeeded.none'));
    expect(screen.get('sync-update-check').props['disabled']).toBe(false);
  });

  test('a failed check says to try again', async () => {
    const screen = renderWaiting(() => Promise.reject(new Error('offline')));
    fire(screen.get('sync-update-check'), 'onPress');
    await settle();
    expect(textsIn(screen.get('sync-update-result'))).toContain(t('sync.updateNeeded.failed'));
  });

  test('says when new data last arrived, not "last connected", since pushes still reach the server', () => {
    const [line] = textsIn(renderWaiting().get('sync-last-synced'));
    expect(line?.startsWith(t('sync.updateNeeded.lastArrived', { relative: '' }).trim())).toBe(
      true,
    );
    const [healthy] = textsIn(renderSync().get('sync-last-synced'));
    expect(healthy?.startsWith(t('sync.status.lastSynced', { relative: '' }).trim())).toBe(true);
  });

  test('a build without over-the-air updates only explains', () => {
    const screen = renderWaiting();
    expect(textsIn(screen.get('sync-reassurance-text')).join('')).toBe(t('sync.updateNeeded.body'));
    expect(screen.query('sync-update-check')).toBeNull();
  });
});

// QA round G (design guide §2, §8): one filled action, and no code at the counter.
describe('what leads on Status data', () => {
  const BAR = 'sync-status-screen.actionBar';
  const inBar = (screen: ReturnType<typeof render>, testID: string): boolean =>
    screen.query(BAR)?.queryAll((node) => node.props['testID'] === testID).length === 1;

  function renderWith(over: Partial<SyncStatusInput>, expandedRejectedOpId: string | null = null) {
    return render(
      <SyncStatusScreen
        input={input(over)}
        currentUser={{ id: 'user-1', initials: 'PO' }}
        onBack={vi.fn()}
        onSyncNow={vi.fn()}
        onOpenRejected={vi.fn()}
        onRetryMedia={vi.fn()}
        onMarkRejectedHandled={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onReenroll={vi.fn()}
        expandedRejectedOpId={expandedRejectedOpId}
      />,
    );
  }

  test('with nothing waiting there is no filled action; "Sinkronkan sekarang" is a quiet link', () => {
    const screen = renderWith({});
    expect(screen.query(BAR)).toBeNull();
    expect(screen.get('sync-now.label').props['children']).toBe(t('sync.action.syncNow'));
  });

  test('with work waiting, "Sinkronkan sekarang" leads in the bottom bar', () => {
    const screen = renderWith({ pendingOperationCount: 2 });
    expect(inBar(screen, 'sync-now')).toBe(true);
  });

  test('with refused changes, "Tandai sudah dicek" leads and "Sinkronkan sekarang" steps back', () => {
    const screen = renderWith({ rejected: REJECTED, pendingOperationCount: 2 });
    expect(inBar(screen, 'sync-rejected-handled')).toBe(true);
    expect(inBar(screen, 'sync-now')).toBe(false);
    expect(screen.query('sync-now')).not.toBeNull();
  });

  test('work held for the owner does not lead and cannot be checked off: the owner decides it', () => {
    const held: RejectedOpRow = {
      ...REJECTED[0]!,
      opId: 'op-held',
      rejectionCode: 'PERMISSION_DENIED',
      rejectionReason: 'core.refusal.heldForOwner',
    };
    const screen = renderWith({ rejected: [held] });
    expect(screen.query(BAR)).toBeNull();
    expect(screen.query('sync-rejected-handled')).toBeNull();
  });

  test('a newer app needed leads with the way to get it', () => {
    const screen = render(
      <SyncStatusScreen
        input={input({ state: state({ lastSyncError: APP_UPDATE_REQUIRED_ERROR_CODE }) })}
        currentUser={null}
        onBack={vi.fn()}
        onSyncNow={vi.fn()}
        onOpenRejected={vi.fn()}
        onRetryMedia={vi.fn()}
        onOpenSwitcher={vi.fn()}
        onReenroll={vi.fn()}
        onCheckForUpdate={vi.fn()}
        expandedRejectedOpId={null}
      />,
    );
    expect(inBar(screen, 'sync-update-check')).toBe(true);
  });

  test('a refused change opens its servisan where the device has it', () => {
    const onOpenTicket = vi.fn();
    const sheet = (ticketId?: string) =>
      render(
        <SyncStatusScreen
          input={input({ rejected: [{ ...REJECTED[0]!, ticketId }] })}
          currentUser={null}
          onBack={vi.fn()}
          onSyncNow={vi.fn()}
          onOpenRejected={vi.fn()}
          onRetryMedia={vi.fn()}
          onOpenTicket={onOpenTicket}
          onOpenSwitcher={vi.fn()}
          onReenroll={vi.fn()}
          expandedRejectedOpId="op-1"
        />,
      );
    fire(sheet('ticket-1').get('sync-rejected-ticket-op-1'), 'onPress');
    expect(onOpenTicket).toHaveBeenCalledWith('ticket-1');
    expect(sheet().query('sync-rejected-ticket-op-1')).toBeNull();
  });

  test('a refused change keeps its code and the server words behind a link', () => {
    const refused = [{ ...REJECTED[0]!, rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x.y' }];
    const screen = renderWith({ rejected: refused }, 'op-1');
    expect(screen.query('sync-rejected-detail-op-1')).not.toBeNull();
    expect(screen.query('sync-rejected-code-op-1')).toBeNull();
    expect(screen.query('sync-rejected-reason-op-1')).toBeNull();

    fire(screen.get('sync-rejected-technical-op-1'), 'onPress');
    expect(textsIn(screen.get('sync-rejected-code-op-1')).join('')).toBe('RULE_VIOLATED');
    expect(textsIn(screen.get('sync-rejected-reason-op-1')).join('')).toBe('x.y');
  });
});

test("a colleague's refused work is one line each, with nothing to open or mark checked", () => {
  const screen = renderSync({
    colleagueRefusals: [
      { userId: 'user-rina', name: 'Rina', count: 4, toCheck: null },
      { userId: 'user-gone', name: null, count: 1, toCheck: null },
    ],
  });
  const line = (id: string) =>
    textsIn(screen.get(`sync-colleague-refusals-${id}`))
      .join('')
      .replaceAll('\u00a0', ' ');
  expect(line('user-rina')).toBe('Rina: 4 ditolakBeri tahu orangnya atau pemilik.');
  expect(line('user-gone')).toBe('Karyawan lain: 1 ditolakBeri tahu orangnya atau pemilik.');
  expect(textsIn(screen.get(TITLE_NODE)).join('')).toBe('Perubahan Anda sudah disinkronkan');
  expect(screen.query('sync-rejected-handled')).toBeNull();
});

test('"Sinkronkan sekarang" sends the photos that wait too, which go up apart from the rest', () => {
  const onSyncNow = vi.fn();
  const onRetryMedia = vi.fn();
  const open = (over: Partial<SyncStatusInput>) =>
    render(
      <SyncStatusScreen
        input={input(over)}
        currentUser={{ id: 'user-1', initials: 'PO' }}
        onBack={vi.fn()}
        onSyncNow={onSyncNow}
        onOpenRejected={vi.fn()}
        onRetryMedia={onRetryMedia}
        onOpenSwitcher={vi.fn()}
        onReenroll={vi.fn()}
        expandedRejectedOpId={null}
      />,
    );
  fire(open({ pendingOperationCount: 2 }).get('sync-now'), 'onPress');
  expect(onSyncNow).toHaveBeenCalledTimes(1);
  expect(onRetryMedia).not.toHaveBeenCalled();
  fire(open({ pendingMediaCount: 3 }).get('sync-now'), 'onPress');
  expect(onSyncNow).toHaveBeenCalledTimes(2);
  expect(onRetryMedia).toHaveBeenCalledTimes(1);
});
