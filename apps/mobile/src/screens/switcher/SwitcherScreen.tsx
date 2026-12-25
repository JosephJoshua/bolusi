/**
 * User Switcher (design-system §8.2) — also the idle-lock screen.
 *
 * Renders `model.ts`'s state; every decision worth explaining lives there. Two things are visible
 * only here:
 *
 *  - THE LOCK HAS NO BACK and says why it is there (`lockMessage`). Left alone, with the work kept,
 *    that is "Terkunci karena lama tidak digunakan. Pekerjaan Anda tetap aman." The second sentence is the whole reason the lock is tolerable
 *    (SEC-AUTH-08): the first thing a technician wants to know when the screen locks mid-repair is
 *    whether they just lost the note they were typing. Answering it on the lock screen, before they
 *    ask, is what stops the shop from raising `idleLockSeconds` to its ceiling.
 *
 *  - A list, not a grid of discs: names never truncate, the role and status ("PIN terkunci") fit
 *    beside them, and it stays virtualized for a store with 30 staff. A search box joins once the
 *    list outgrows a screen (`SWITCHER_SEARCH_MIN`).
 */
import { t } from '@bolusi/i18n';
import {
  AppShell,
  type AppShellBack,
  Banner,
  Chip,
  List,
  SearchField,
  SyncChip,
  space,
  type ListState,
  type SyncChipState,
} from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { LockReason } from '@bolusi/device/session/shell-session';
import type { SwitcherMode } from '@bolusi/device/navigation/zone';
import { syncChipAccessibilityLabels } from '../sync-status/chip-a11y.js';

import {
  filterUsers,
  lockMessage,
  SWITCHER_EMPTY_HINT_KEY,
  SWITCHER_LOCK_KEY,
  SWITCHER_SEARCH_MIN,
  type SwitcherState,
  type SwitcherUser,
} from '@bolusi/device/models/switcher/model';
import { UserRow } from './UserRow.js';

export interface SwitcherScreenProps {
  readonly state: SwitcherState;
  readonly mode: SwitcherMode;
  /** Why the lock is showing; left alone when not given. */
  readonly lockReason?: LockReason | null | undefined;
  /** Whose account the `removed` lock is about. */
  readonly removedName?: string | null | undefined;
  /** The lock dropped what was open: it does not say the work is safe. */
  readonly workDropped?: boolean | undefined;
  /** Null when acting as the lock — §8.2: no header back (it would walk into the last session). */
  readonly onBack: (() => void) | null;
  readonly onSelect: (user: SwitcherUser) => void;
  /**
   * §5 Empty-state recovery (task 168, D27): open Device Enrolment to RE-ENROL this handset.
   *
   * Rendered IFF supplied — `EmptyState` gates its CTA on the handler existing (EmptyState.tsx:20-27),
   * which is what made D23 §3's removal structural rather than a promise. It is still structural: a
   * caller that cannot service the flow passes nothing and no button appears. It is NOT `noop`-able;
   * a dead control here is the exact defect task 130 removed.
   */
  readonly onReenroll?: (() => void) | undefined;
  /**
   * §5's Error retry: re-run the directory read that failed. RE-RUN, not "go away" — see
   * `onUnauthorizedBack` for why the distinction is a prop and not a comment.
   */
  readonly onRetry: () => void;
  /**
   * §5's Unauthorized back.
   *
   * A SEPARATE PROP FROM `onRetry`, which is the whole point (task 130). Both arms used to be handed
   * the same `onRetry`, so "coba lagi" on the error state and "kembali" on the unauthorized state
   * were literally one function — two different user intents behind one callback, and the composition
   * root passed `noop` for it, so both dead-ended. A single prop cannot be half-wired: whatever it
   * gets, one of the two arms is doing the wrong thing. Splitting it makes the wrong wiring a
   * compile-visible fact rather than a behaviour nobody can see.
   */
  readonly onUnauthorizedBack: () => void;
  readonly syncChip: SyncChipState;
  /** Count of unsent `local` ops — the `pending` chip shows it and its a11y label announces it. */
  readonly pendingCount: number;
  readonly onOpenSync: () => void;
  /** Who is signed in when the switcher was opened from a session; null on the lock or at start. */
  readonly currentUserId?: string | null | undefined;
  /** Users whose PIN is locked after too many wrong tries, so they know before they tap. */
  readonly lockedUserIds?: ReadonlySet<string> | undefined;
}

export function SwitcherScreen({
  state,
  mode,
  lockReason,
  removedName = null,
  workDropped = false,
  onBack,
  onSelect,
  onRetry,
  onUnauthorizedBack,
  onReenroll,
  syncChip,
  pendingCount,
  onOpenSync,
  currentUserId = null,
  lockedUserIds = NO_IDS,
}: SwitcherScreenProps): React.JSX.Element {
  const [query, setQuery] = useState('');
  const users = state.kind === 'ready' ? state.users : [];
  const searchable = users.length >= SWITCHER_SEARCH_MIN;
  const shown = useMemo(
    () => (searchable ? filterUsers(users, query) : users),
    [searchable, users, query],
  );
  const listState: ListState<SwitcherUser> =
    state.kind === 'loading'
      ? { kind: 'loading' }
      : state.kind === 'empty'
        ? {
            kind: 'empty',
            empty: {
              title: t('core.status.empty'),
              // D23 §3 removed the old create-CTA because nothing could service it; D27 restores a
              // control that CAN — it re-enrols this handset (task 168), which is the only in-app way
              // out of an empty roster. Still structural, not a flag: `EmptyState` renders the CTA
              // IFF a handler is supplied (EmptyState.tsx:20-27), so a caller that cannot service the
              // flow passes none and the affordance genuinely does not exist.
              //
              // The hint stays and still reads true — asking the owner remains the normal path; the
              // button is for when the owner IS the person who can no longer sign in. (It once held
              // `auth.enroll.instruction`, the WIZARD's copy, which addressed a login form this
              // screen does not have.)
              hint: t(SWITCHER_EMPTY_HINT_KEY),
              ...(onReenroll === undefined
                ? {}
                : { createLabel: t('auth.switcher.reenroll'), onCreate: onReenroll }),
              testID: 'switcher-empty',
            },
          }
        : state.kind === 'error'
          ? {
              kind: 'error',
              error: {
                title: t('auth.staff.loadFailed'),
                errorCode: state.code,
                detailsLabel: t('core.status.supportDetails'),
                retryLabel: t('core.action.retry'),
                onRetry,
                testID: 'switcher-error',
              },
            }
          : state.kind === 'unauthorized'
            ? {
                kind: 'unauthorized',
                unauthorized: {
                  title: t('core.errors.PERMISSION_DENIED'),
                  backLabel: t('core.action.back'),
                  onBack: onUnauthorizedBack,
                  testID: 'switcher-unauthorized',
                },
              }
            : shown.length === 0
              ? {
                  kind: 'empty',
                  empty: { title: t('auth.switcher.noMatches'), testID: 'switcher-no-matches' },
                }
              : { kind: 'ready', items: shown };

  const back: AppShellBack = onBack === null ? {} : { onBack, backLabel: t('core.action.back') };
  return (
    <AppShell
      title={t('auth.switcher.title')}
      // Opened from a session it is a step with a back arrow, titled like every other step; as the
      // lock it is the top of the app.
      {...back}
      titleVariant={onBack === null ? undefined : 'detail'}
      syncChip={
        <SyncChip
          state={syncChip}
          pendingCount={pendingCount}
          accessibilityLabels={syncChipAccessibilityLabels({ pendingCount })}
          onPress={onOpenSync}
        />
      }
      avatar={<View testID="switcher-no-avatar" />}
      banner={
        mode === 'lock' ? (
          <Banner
            variant="info"
            message={lockMessage(
              { reason: lockReason ?? 'idle_lock', removedName },
              workDropped ? 'auth.switcher.idleLockedOnly' : SWITCHER_LOCK_KEY,
            )}
            testID="switcher-lock-banner"
          />
        ) : undefined
      }
      testID="switcher-screen"
    >
      {searchable ? (
        <View style={styles.search}>
          <SearchField
            placeholder={t('auth.switcher.search')}
            accessibilityLabel={t('core.action.search')}
            clearLabel={t('core.action.clearSearch')}
            value={query}
            onChangeText={setQuery}
            testID="switcher-search"
          />
        </View>
      ) : null}
      <View style={styles.list}>
        <List
          state={listState}
          keyExtractor={(user) => user.id}
          renderRow={(user) => (
            <UserRow
              id={user.id}
              name={user.name}
              roleKeys={user.roleKeys}
              status={statusChip(user, currentUserId, lockedUserIds)}
              onPress={() => onSelect(user)}
              testID={`switcher-user-${user.id}`}
            />
          )}
          testID="switcher-list"
        />
      </View>
    </AppShell>
  );
}

/**
 * What the person should know before tapping: their PIN is locked (only the owner can open it), they
 * have no PIN yet (they will make one), or they are the one already signed in.
 */
function statusChip(
  user: SwitcherUser,
  currentUserId: string | null,
  lockedUserIds: ReadonlySet<string>,
): React.JSX.Element | undefined {
  if (lockedUserIds.has(user.id)) {
    return (
      <Chip
        label={t('auth.switcher.locked')}
        icon="lock"
        tone="warning"
        testID={`switcher-user-locked-${user.id}`}
      />
    );
  }
  if (user.needsFirstPin) {
    return (
      <Chip label={t('auth.switcher.noPin')} icon="pin" testID={`switcher-user-nopin-${user.id}`} />
    );
  }
  if (user.id === currentUserId) {
    return (
      <Chip
        label={t('auth.switcher.current')}
        icon="success"
        tone="success"
        testID={`switcher-user-current-${user.id}`}
      />
    );
  }
  return undefined;
}

const NO_IDS: ReadonlySet<string> = new Set();

const styles = StyleSheet.create({
  search: { marginBottom: space.sm },
  // Rows run edge to edge, like every list; their text lines up with the search field.
  list: { flex: 1, marginHorizontal: -space.lg },
});
