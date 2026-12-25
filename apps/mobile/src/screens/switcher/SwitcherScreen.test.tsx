// SwitcherScreen renders the idle-LOCK banner only when it is acting as the lock (design-system §8.2,
// SEC-AUTH-08) — this file mounts the real screen to prove the `mode` prop is wired through.
//
// ── WHY THIS FILE EXISTS (task 69) ──────────────────────────────────────────────────────────────
// `model.test.ts` covers the switcher's ordering, search, and state derivation. None of it renders
// the screen, so nothing sees the one wiring that lives ONLY in `SwitcherScreen`: `mode === 'lock'`
// draws `<Banner … testID="switcher-lock-banner">`, and any other mode draws nothing. That banner is
// SEC-AUTH-08's whole reason the idle lock is tolerable — it tells a technician, before they ask,
// that the work they were typing is safe. A refactor that dropped the `mode === 'lock' ?` guard would
// leave every model test green while the lock lost its explanation (or a `choose` switch grew one).
//
// The assertion is presence/absence of a testID (public structure), never the banner's copy — T-4.
import { t } from '@bolusi/i18n';
import { describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { SwitcherScreen } from './SwitcherScreen.js';
import type { SwitcherState, SwitcherUser } from '@bolusi/device/models/switcher/model';

const USER: SwitcherUser = {
  id: 'u-siti',
  name: 'Siti Rahayu',
  photoMediaId: null,
  lastActiveAt: 3_000,
  needsFirstPin: false,
  roleKeys: ['store_owner'],
};

const READY: SwitcherState = { kind: 'ready', users: [USER] };

function renderSwitcher(
  mode: 'lock' | 'choose',
  chip: { readonly syncChip?: 'synced' | 'pending'; readonly pendingCount?: number } = {},
) {
  return render(
    <SwitcherScreen
      state={READY}
      mode={mode}
      // As the lock there is deliberately no back (§8.2); as the chooser there is.
      onBack={mode === 'lock' ? null : vi.fn()}
      onSelect={vi.fn()}
      onRetry={vi.fn()}
      onUnauthorizedBack={vi.fn()}
      syncChip={chip.syncChip ?? 'synced'}
      pendingCount={chip.pendingCount ?? 0}
      onOpenSync={vi.fn()}
    />,
  );
}

describe('the idle-lock banner is wired to `mode` (design-system §8.2 / SEC-AUTH-08)', () => {
  test('mode="lock" renders the lock banner — the screen tells the user their work is safe', () => {
    const screen = renderSwitcher('lock');
    expect(screen.query('switcher-lock-banner')).not.toBeNull();
  });

  test('it says why it locked, naming whoever may no longer sign in', () => {
    const why = (props: Partial<Parameters<typeof SwitcherScreen>[0]>): string => {
      const screen = render(
        <SwitcherScreen
          state={READY}
          mode="lock"
          onBack={null}
          onSelect={vi.fn()}
          onRetry={vi.fn()}
          onUnauthorizedBack={vi.fn()}
          syncChip="synced"
          pendingCount={0}
          onOpenSync={vi.fn()}
          {...props}
        />,
      );
      return textsIn(screen.get('switcher-lock-banner')).join(' ').replaceAll('\u00a0', ' ');
    };
    expect(why({ lockReason: 'idle_lock' })).toContain(t('auth.switcher.idleLocked'));
    expect(why({ lockReason: 'idle_lock', workDropped: true })).toContain(
      t('auth.switcher.idleLockedOnly'),
    );
    expect(why({ lockReason: 'manual_lock' })).toContain(t('auth.switcher.manualLocked'));
    expect(why({ lockReason: 'session_ended' })).toContain(t('auth.switcher.sessionEnded'));
    expect(why({ lockReason: 'removed', removedName: 'Rina' })).toContain('Rina');
  });

  test('POSITIVE CONTROL: mode="choose" renders NO lock banner — the banner is driven by the mode', () => {
    // Without this, the test above would pass on a screen that showed the lock banner unconditionally,
    // alarming every ordinary user-switch with a lock explanation that does not apply.
    const screen = renderSwitcher('choose');
    expect(screen.query('switcher-lock-banner')).toBeNull();
  });
});

describe("the pending chip announces THIS screen's unsent-op count (task 144 review)", () => {
  // The `pending` a11y label interpolates the count of unsent ops. This screen takes `syncChip` as a
  // bare state and builds the label map itself, so it must thread its own `pendingCount` into the
  // builder. A screen that dropped that prop would announce a CONSTANT — the old `?? 0` default,
  // "0 perubahan belum terkirim" (0 unsent) — on a chip that is `pending` precisely because ops ARE
  // unsent, the one channel §6.3/§6.4 says must carry the state. The regression was exactly this:
  // three screens called the builder with no count. Copy is never asserted (T-4) — only that two
  // different counts yield two different announcements, which a constant can never do.
  test('a different count changes the announcement — the prop reaches the label, not a constant', () => {
    const few = renderSwitcher('choose', { syncChip: 'pending', pendingCount: 3 });
    const many = renderSwitcher('choose', { syncChip: 'pending', pendingCount: 9 });
    const fewLabel = few.get('ui.syncChip').props['accessibilityLabel'];
    const manyLabel = many.get('ui.syncChip').props['accessibilityLabel'];
    expect(fewLabel).not.toBe(manyLabel);
  });
});

describe("the card shows the user's role line, driven by roleKeys (design-system §8.2, item 6)", () => {
  // The role name lives ONLY here — model.ts stays copy-free — so this is the only place the wiring
  // `roleKeys → <Text testID=switcher-user-role-*>` is observable. Precedence (store_owner over
  // staff) is proven at the core layer (`resolveDisplayRoleKeys`); this file proves the field is
  // rendered when present and OMITTED when empty. Copy is never asserted (T-4) — only the testID's
  // presence/absence, which a hardcoded label could not make conditional.
  function renderUser(roleKeys: readonly string[]) {
    const user: SwitcherUser = { ...USER, roleKeys };
    return render(
      <SwitcherScreen
        state={{ kind: 'ready', users: [user] }}
        mode="choose"
        onBack={vi.fn()}
        onSelect={vi.fn()}
        onRetry={vi.fn()}
        onUnauthorizedBack={vi.fn()}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
      />,
    );
  }

  test('a user with a role renders the role line', () => {
    const screen = renderUser(['store_owner']);
    expect(screen.query(`switcher-user-${USER.id}.secondary`)).not.toBeNull();
  });

  test('POSITIVE CONTROL: a user with no role grant renders NO role line', () => {
    // Without this, the test above would pass on a screen that printed a role line unconditionally —
    // an empty muted line under every unroled name, and a raw key for any role with no catalog row.
    const screen = renderUser([]);
    expect(screen.query(`switcher-user-${USER.id}.secondary`)).toBeNull();
  });
});

describe('each row says what will happen before the tap', () => {
  const LOCKED: SwitcherUser = { ...USER, id: 'u-yosua', name: 'Yosua Kogoya' };
  const NEW: SwitcherUser = { ...USER, id: 'u-maria', name: 'Maria Wenda', needsFirstPin: true };

  function renderRows(over: {
    currentUserId?: string | null;
    lockedUserIds?: ReadonlySet<string>;
  }) {
    return render(
      <SwitcherScreen
        state={{ kind: 'ready', users: [USER, LOCKED, NEW] }}
        mode="choose"
        onBack={vi.fn()}
        onSelect={vi.fn()}
        onRetry={vi.fn()}
        onUnauthorizedBack={vi.fn()}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
        currentUserId={over.currentUserId ?? null}
        lockedUserIds={over.lockedUserIds ?? new Set<string>()}
      />,
    );
  }

  test('a locked PIN, a missing PIN and the current user each get their own mark, and only they do', () => {
    const screen = renderRows({ currentUserId: USER.id, lockedUserIds: new Set([LOCKED.id]) });
    expect(screen.query(`switcher-user-locked-${LOCKED.id}`)).not.toBeNull();
    expect(screen.query(`switcher-user-nopin-${NEW.id}`)).not.toBeNull();
    expect(screen.query(`switcher-user-current-${USER.id}`)).not.toBeNull();

    expect(screen.query(`switcher-user-locked-${USER.id}`)).toBeNull();
    expect(screen.query(`switcher-user-nopin-${LOCKED.id}`)).toBeNull();
    expect(screen.query(`switcher-user-current-${LOCKED.id}`)).toBeNull();
  });

  test('POSITIVE CONTROL: nobody locked and no current user ⇒ only the missing-PIN mark shows', () => {
    const screen = renderRows({});
    expect(screen.query(`switcher-user-locked-${LOCKED.id}`)).toBeNull();
    expect(screen.query(`switcher-user-current-${USER.id}`)).toBeNull();
    expect(screen.query(`switcher-user-nopin-${NEW.id}`)).not.toBeNull();
  });
});

describe('search appears only for a long roster, and narrows it', () => {
  const many: SwitcherUser[] = [
    'Siti Rahayu',
    'Yosua Kogoya',
    'Maria Wenda',
    'Andi Pratama',
    'Budi Santoso',
    'Paulus Mandowen',
    'Dewi Lestari',
    'Ruben Wanggai',
  ].map((name, i) => ({ ...USER, id: `u-${i}`, name }));

  function renderMany(users: readonly SwitcherUser[]) {
    return render(
      <SwitcherScreen
        state={{ kind: 'ready', users }}
        mode="choose"
        onBack={vi.fn()}
        onSelect={vi.fn()}
        onRetry={vi.fn()}
        onUnauthorizedBack={vi.fn()}
        syncChip="synced"
        pendingCount={0}
        onOpenSync={vi.fn()}
      />,
    );
  }

  test('a short roster has no search box', () => {
    expect(renderMany(many.slice(0, 3)).query('switcher-search')).toBeNull();
  });

  test('a typo still finds the person, and the others drop out', () => {
    const screen = renderMany(many);
    fire(screen.get('switcher-search.field'), 'onChangeText', 'mandowen');
    expect(screen.query('switcher-user-u-5')).not.toBeNull();
    expect(screen.query('switcher-user-u-0')).toBeNull();

    fire(screen.get('switcher-search.field'), 'onChangeText', 'zzzzzz');
    expect(screen.query('switcher-no-matches')).not.toBeNull();
  });
});
