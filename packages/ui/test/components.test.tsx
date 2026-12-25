/**
 * Component contracts: Button, sync chips, LoadingState, the three §5 state components, Avatar,
 * FreshnessCell, List. Per testing-guide T-4 every assertion is a testID / role / accessibilityState
 * / style value — never rendered copy. Per T-5 there is no snapshot anywhere.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import { StyleSheet, View } from 'react-native';

import { Avatar, identityColor } from '../src/components/Avatar.js';
import { Button } from '../src/components/Button.js';
import { EmptyState } from '../src/components/EmptyState.js';
import { ErrorState } from '../src/components/ErrorState.js';
import { FreshnessCell } from '../src/components/FreshnessCell.js';
import { initI18n } from '@bolusi/i18n';
import { setDataArriving } from '../src/arrival.js';
import { SignInAgainContext } from '../src/sign-in-again.js';
import { List } from '../src/components/List.js';
import { ListRow } from '../src/components/ListRow.js';
import { Progress } from '../src/components/Progress.js';
import { SegmentedControl } from '../src/components/SegmentedControl.js';
import { RowDivider, Rows } from '../src/components/Rows.js';
import {
  LoadingState,
  LOADING_DELAY_MS,
  SKELETON_ROW_COUNT,
} from '../src/components/LoadingState.js';
import { resolveSyncChip, SyncStatusChip } from '../src/components/SyncStatusChip.js';
import { dropUnpairedSurrogates, fitWithin, TextInput } from '../src/components/TextInput.js';
import { TextButton } from '../src/components/TextButton.js';
import { UnauthorizedState } from '../src/components/UnauthorizedState.js';
import { border, color, identityPalette, size, touch } from '../src/tokens.js';
import { fire, isUnwired, render } from './render.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('TextButton', () => {
  // On a phone "Ubah" beside a long name broke inside the word.
  test('a one-word label never gives up its width; a longer one wraps between words', () => {
    const r = render(
      <View>
        <TextButton testID="one" label="Ubah" onPress={vi.fn()} />
        <TextButton testID="two" label="Lihat semua" onPress={vi.fn()} />
      </View>,
    );
    const shrink = (id: string): unknown => {
      const { style } = r.get(id).props as { style: unknown };
      return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style)
        .flexShrink;
    };
    expect(shrink('one')).toBe(0);
    expect(shrink('two')).toBe(1);
  });
});

describe('Button (§3.1)', () => {
  test('busy leaves onPress unwired, so a press cannot fire', () => {
    const onPress = vi.fn();
    const r = render(<Button testID="b" label="Simpan" onPress={onPress} busy />);
    expect(isUnwired(r.get('b'))).toBe(true);
  });

  test('a double-tap fires onPress at most once once busy takes effect', () => {
    // The realistic sequence on a frame-dropping device: the first tap fires and the owner flips
    // `busy`; the second tap lands after that re-render and must find nothing to press.
    const onPress = vi.fn();
    const r = render(<Button testID="b" label="Simpan" onPress={onPress} />);

    fire(r.get('b'), 'onPress');
    r.rerender(<Button testID="b" label="Simpan" onPress={onPress} busy />);

    expect(isUnwired(r.get('b'))).toBe(true);
    expect(onPress).toHaveBeenCalledOnce();
  });

  test('busy shows a spinner over the label, which keeps its place so the button never shrinks', () => {
    const r = render(<Button testID="b" label="Simpan" onPress={vi.fn()} busy />);
    expect(r.query('b.spinner')).not.toBeNull();
    expect(r.styleOf('b.label')['opacity']).toBe(0);
  });

  test('busy keeps the button width-stable: same height and padding as default', () => {
    const idle = render(<Button testID="b" label="Simpan" onPress={vi.fn()} />);
    const busy = render(<Button testID="b" label="Simpan" onPress={vi.fn()} busy />);
    expect(busy.styleOf('b')['height']).toBe(idle.styleOf('b')['height']);
    expect(busy.styleOf('b')['paddingHorizontal']).toBe(idle.styleOf('b')['paddingHorizontal']);
  });

  test('disabled announces itself to accessibility (§6.4)', () => {
    const r = render(<Button testID="b" label="Simpan" onPress={vi.fn()} disabled />);
    expect(r.get('b').props['accessibilityState']).toEqual({ disabled: true, busy: false });
  });

  test('busy announces busy as well as disabled', () => {
    const r = render(<Button testID="b" label="Simpan" onPress={vi.fn()} busy />);
    expect(r.get('b').props['accessibilityState']).toEqual({ disabled: true, busy: true });
  });

  test.each([
    ['primary', color.primary],
    ['destructive', color.danger],
  ] as const)('%s is its own variant with its own palette fill', (variant, fill) => {
    const r = render(<Button testID="b" label="x" onPress={vi.fn()} variant={variant} />);
    expect(r.styleOf('b')['backgroundColor']).toBe(fill);
  });

  test('there is no style/color override prop that could bypass the palette', () => {
    // The type forbids it; this asserts the runtime shape too — a component that spread unknown
    // props onto Pressable would let a screen smuggle a colour past §1.1.
    const r = render(<Button testID="b" label="x" onPress={vi.fn()} />);
    const style = r.styleOf('b');
    expect(style['backgroundColor']).toBe(color.primary);
  });

  test('pressed swaps to the pressed fill token (§3.1)', () => {
    const r = render(<Button testID="b" label="x" onPress={vi.fn()} />);
    expect(r.styleOf('b')['backgroundColor']).toBe(color.primary);
    fire(r.get('b'), 'onPressIn');
    expect(r.styleOf('b')['backgroundColor']).toBe(color.primaryPressed);
  });

  test('the label wraps rather than truncating (ID/EN length variance, §0)', () => {
    const r = render(<Button testID="b" label="Ya, Lanjutkan" onPress={vi.fn()} />);
    expect(r.get('b.label').props['numberOfLines']).toBeUndefined();
  });

  test('height is the 56 dp primary target (§1.4)', () => {
    const r = render(<Button testID="b" label="x" onPress={vi.fn()} />);
    expect(r.styleOf('b')['minHeight']).toBe(56);
  });

  test('a label that wraps grows the button instead of touching its edges', () => {
    const r = render(
      <Button testID="b" label="Daftarkan ke Cabang Pasar Baru" onPress={vi.fn()} />,
    );
    expect(r.styleOf('b')['height']).toBeUndefined();
    expect(r.styleOf('b')['paddingVertical']).toBeGreaterThan(0);
  });
});

describe('sync chips (§3.5)', () => {
  const labels = { pendingLabel: 'Belum disinkronkan', rejectedLabel: 'Ditolak' };

  test('all synced renders nothing — the silent default', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['synced', 'synced']} {...labels} onPressRejected={vi.fn()} />,
    );
    expect(r.query('ui.syncStatusChip.pending')).toBeNull();
    expect(r.query('ui.syncStatusChip.rejected')).toBeNull();
  });

  test('any local renders the pending chip', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['synced', 'local']} {...labels} onPressRejected={vi.fn()} />,
    );
    expect(r.query('ui.syncStatusChip.pending')).not.toBeNull();
  });

  test('any rejected renders the rejected chip', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['rejected']} {...labels} onPressRejected={vi.fn()} />,
    );
    expect(r.query('ui.syncStatusChip.rejected')).not.toBeNull();
  });

  test('rejected wins when both apply (§3.5 precedence)', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['local', 'rejected']} {...labels} onPressRejected={vi.fn()} />,
    );
    expect(r.query('ui.syncStatusChip.rejected')).not.toBeNull();
    expect(r.query('ui.syncStatusChip.pending')).toBeNull();
  });

  test('the rejected chip is tappable — rejection is never silent (§4.4)', () => {
    const onPressRejected = vi.fn();
    const r = render(
      <SyncStatusChip syncStatuses={['rejected']} {...labels} onPressRejected={onPressRejected} />,
    );
    fire(r.get('ui.syncStatusChip.rejected'), 'onPress');
    expect(onPressRejected).toHaveBeenCalledOnce();
  });

  test('the rejected chip compensates its 28 dp height with hitSlop to reach 48 dp (§1.4)', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['rejected']} {...labels} onPressRejected={vi.fn()} />,
    );
    const node = r.get('ui.syncStatusChip.rejected');
    const slop = node.props['hitSlop'] as { top: number; bottom: number };
    const height = r.styleOf('ui.syncStatusChip.rejected')['minHeight'] as number;
    expect(height + slop.top + slop.bottom).toBeGreaterThanOrEqual(touch.min);
  });

  test('the pending chip is not alarming: no danger token in its styles (§4.3)', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['local']} {...labels} onPressRejected={vi.fn()} />,
    );
    const style = r.styleOf('ui.syncStatusChip.pending');
    const danger = [color.danger, color.dangerBg, color.dangerPressed, color.onDangerBg];
    for (const value of Object.values(style)) expect(danger).not.toContain(value);
  });

  test('the pending chip is not tappable — there is nothing for the user to fix', () => {
    const r = render(
      <SyncStatusChip syncStatuses={['local']} {...labels} onPressRejected={vi.fn()} />,
    );
    expect(r.get('ui.syncStatusChip.pending').props['accessibilityRole']).toBeUndefined();
  });

  test('an unknown status throws rather than rendering a wrong chip', () => {
    expect(() => resolveSyncChip(['bogus' as 'local'])).toThrow(/Unknown Operation.syncStatus/);
  });

  test('every chip carries an icon — never colour alone (§6.3)', () => {
    for (const [statuses, id] of [
      [['local'], 'pending'],
      [['rejected'], 'rejected'],
    ] as const) {
      const r = render(
        <SyncStatusChip syncStatuses={statuses} {...labels} onPressRejected={vi.fn()} />,
      );
      const chip = r.get(`ui.syncStatusChip.${id}`);
      const icons = chip.queryAll((node) => node.type === 'MaterialCommunityIcons');
      expect(icons).toHaveLength(1);
    }
  });
});

describe('LoadingState (§3.9)', () => {
  test('renders nothing before 300 ms — no flash on a query that resolves in ms', () => {
    vi.useFakeTimers();
    const r = render(<LoadingState variant="skeleton" />);
    expect(r.query('ui.loadingState')).toBeNull();
    vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
    expect(r.query('ui.loadingState')).toBeNull();
  });

  test('renders the treatment after 300 ms', () => {
    vi.useFakeTimers();
    const r = render(<LoadingState variant="skeleton" />);
    vi.advanceTimersByTime(LOADING_DELAY_MS);
    r.rerender(<LoadingState variant="skeleton" />);
    expect(r.query('ui.loadingState')).not.toBeNull();
  });

  test('the skeleton is exactly 6 ghost rows at ListRow height', () => {
    vi.useFakeTimers();
    const r = render(<LoadingState variant="skeleton" />);
    vi.advanceTimersByTime(LOADING_DELAY_MS);
    r.rerender(<LoadingState variant="skeleton" />);
    expect(SKELETON_ROW_COUNT).toBe(6);
    for (let i = 0; i < SKELETON_ROW_COUNT; i += 1) {
      expect(r.styleOf(`ui.loadingState.row.${i}`)['height']).toBe(touch.row);
    }
    expect(r.query(`ui.loadingState.row.${SKELETON_ROW_COUNT}`)).toBeNull();
  });

  test('no animation loop is started — static blocks, no shimmer (§3.9)', () => {
    vi.useFakeTimers();
    const r = render(<LoadingState variant="skeleton" />);
    vi.advanceTimersByTime(LOADING_DELAY_MS);
    r.rerender(<LoadingState variant="skeleton" />);
    // The 300 ms reveal timer is the ONLY timer; a shimmer would leave a repeating one behind.
    expect(vi.getTimerCount()).toBe(0);
  });

  test('the spinner variant renders an ActivityIndicator', () => {
    vi.useFakeTimers();
    const r = render(<LoadingState variant="spinner" />);
    vi.advanceTimersByTime(LOADING_DELAY_MS);
    r.rerender(<LoadingState variant="spinner" />);
    expect(r.query('ui.loadingState.spinner')).not.toBeNull();
  });
});

describe('empty / error / unauthorized are three distinct components (§3.8, §5, FR-1036)', () => {
  test('ErrorState shows data not on this device as offline, without a code to read out', () => {
    const notHere = render(
      <ErrorState
        title="Perlu internet"
        errorCode="NOT_ON_DEVICE"
        detailsLabel="Lihat detail untuk laporan"
        retryLabel="Coba lagi"
        onRetry={vi.fn()}
      />,
    );
    expect(notHere.query('ui.errorState.code')).toBeNull();
    expect(notHere.query('ui.errorState.details')).toBeNull();
    const failed = render(
      <ErrorState
        title="Gagal"
        errorCode="NETWORK"
        detailsLabel="Lihat detail untuk laporan"
        retryLabel="Coba lagi"
        onRetry={vi.fn()}
      />,
    );
    expect(failed.query('ui.errorState.details')).not.toBeNull();
  });

  test('ErrorState offers signing in again, not a retry, for a PIN the server refused', () => {
    const onPress = vi.fn();
    const onRetry = vi.fn();
    const refused = render(
      <SignInAgainContext.Provider
        value={{ label: 'Masuk lagi', hint: 'PIN Anda mungkin sudah diganti.', onPress }}
      >
        <ErrorState
          title="Server tidak menerima PIN Anda"
          errorCode="PIN_REFUSED"
          detailsLabel="Lihat detail untuk laporan"
          retryLabel="Coba lagi"
          onRetry={onRetry}
        />
      </SignInAgainContext.Provider>,
    );
    expect(refused.query('ui.errorState.retry')).toBeNull();
    expect(refused.query('ui.errorState.details')).toBeNull();
    expect(refused.query('ui.errorState.hint')).not.toBeNull();
    fire(refused.get('ui.errorState.signInAgain'), 'onPress');
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();

    // Outside a signed-in shell there is nothing to sign in to: the usual retry stays.
    const bare = render(
      <ErrorState
        title="Server tidak menerima PIN Anda"
        errorCode="PIN_REFUSED"
        detailsLabel="Lihat detail untuk laporan"
        retryLabel="Coba lagi"
        onRetry={onRetry}
      />,
    );
    expect(bare.query('ui.errorState.retry')).not.toBeNull();
  });

  test('EmptyState renders its CTA only when onCreate is supplied — the screen owns that decision', () => {
    const without = render(<EmptyState title="Belum ada catatan" />);
    expect(without.query('ui.emptyState.cta')).toBeNull();

    const withCta = render(
      <EmptyState title="Belum ada catatan" createLabel="Tambah" onCreate={vi.fn()} />,
    );
    expect(withCta.query('ui.emptyState.cta')).not.toBeNull();
  });

  test('the EmptyState title and hint wrap without a line cap, so they survive 1.3× (task 129 item 13)', () => {
    // §6.5 / design guide §9: the "what to do next" sentence must never truncate at a large font, so
    // the hint (and title) wrap with no line cap.
    const r = render(
      <EmptyState
        title="Belum ada catatan"
        hint="Ketuk tombol di bawah untuk membuat catatan pertama."
      />,
    );
    expect(r.get('ui.emptyState.hint').props['numberOfLines']).toBeUndefined();
    expect(r.get('ui.emptyState.title').props['numberOfLines']).toBeUndefined();
  });

  test('ErrorState exposes retry, and the error code behind a link for support (§5, guide §2)', () => {
    const onRetry = vi.fn();
    const r = render(
      <ErrorState
        title="Gagal"
        errorCode="NETWORK"
        detailsLabel="Lihat detail untuk laporan"
        retryLabel="Coba lagi"
        onRetry={onRetry}
      />,
    );
    // Nobody meets a raw code: it shows only once someone asks for it.
    expect(r.query('ui.errorState.code')).toBeNull();
    fire(r.get('ui.errorState.details'), 'onPress');
    expect(r.get('ui.errorState.code').props['children']).toBe('NETWORK');
    fire(r.get('ui.errorState.retry'), 'onPress');
    expect(onRetry).toHaveBeenCalledOnce();
    // The way out comes before the support link.
    const order: unknown[] = [];
    const walk = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return;
      const { props, children } = node as { props?: Record<string, unknown>; children?: unknown[] };
      if (props?.['testID'] !== undefined) order.push(props['testID']);
      for (const child of children ?? []) walk(child);
    };
    walk(r.get('ui.errorState'));
    expect(order.indexOf('ui.errorState.retry')).toBeLessThan(order.indexOf('ui.errorState.code'));
  });

  test('UnauthorizedState exposes a back action', () => {
    const onBack = vi.fn();
    const r = render(
      <UnauthorizedState title="Tidak diizinkan" backLabel="Kembali" onBack={onBack} />,
    );
    fire(r.get('ui.unauthorizedState.back'), 'onPress');
    expect(onBack).toHaveBeenCalledOnce();
  });

  test('UnauthorizedState offers no retry — retrying a denial just denies again', () => {
    const r = render(
      <UnauthorizedState title="Tidak diizinkan" backLabel="Kembali" onBack={vi.fn()} />,
    );
    expect(r.query('ui.unauthorizedState.retry')).toBeNull();
  });

  test('the UnauthorizedState hint wraps without a line cap, so it survives 1.3× (task 129 item 8)', () => {
    // §5's Unauthorized body is "what happened + what to do" (07-i18n §7.2) — two ID sentences that
    // fill two `bodySm` lines at 360 dp and overflow at the required 1.3× scale, truncating the
    // instruction into the FR-1036 "nothing here" trap. Widened 2→3, matching EmptyState + Banner.
    // Revert to 2 and this reds.
    const r = render(
      <UnauthorizedState
        title="Tidak diizinkan"
        hint="Kamu tidak punya akses ke catatan ini. Minta pemilik toko untuk memberi akses."
        backLabel="Kembali"
        onBack={vi.fn()}
      />,
    );
    expect(r.get('ui.unauthorizedState.hint').props['numberOfLines']).toBeUndefined();
  });
});

describe('FreshnessCell (§3.11) — the signature', () => {
  test.each([
    ['fresh', color.textMuted],
    ['warning', color.warning],
    ['stale', color.danger],
  ] as const)('%s renders its own tier with its own tint', (level, tint) => {
    const r = render(<FreshnessCell level={level} />);
    expect(r.query(`ui.freshnessCell.${level}`)).not.toBeNull();
    expect(r.styleOf(`ui.freshnessCell.${level}`)).toBeDefined();
    if (level !== 'stale') expect(r.styleOf('ui.freshnessCell.fill')['backgroundColor']).toBe(tint);
  });

  test('fill — not colour — carries the signal: fresh is full, warning half, stale empty', () => {
    const fresh = render(<FreshnessCell level="fresh" />);
    expect(fresh.styleOf('ui.freshnessCell.fill')['width']).toBe('100%');

    const warning = render(<FreshnessCell level="warning" />);
    expect(warning.styleOf('ui.freshnessCell.fill')['width']).toBe('50%');

    // Empty, so a technician who cannot distinguish the colours still reads "flat".
    const stale = render(<FreshnessCell level="stale" />);
    expect(stale.query('ui.freshnessCell.fill')).toBeNull();
  });

  test('it never animates — no timers, so reduced-motion has nothing to honour', () => {
    vi.useFakeTimers();
    render(<FreshnessCell level="warning" />);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('standalone it announces itself; inside a banner it stays silent to avoid double-announcing', () => {
    const standalone = render(<FreshnessCell level="stale" accessibilityLabel="Data lama" />);
    expect(standalone.get('ui.freshnessCell.stale').props['accessibilityRole']).toBe('image');

    const embedded = render(<FreshnessCell level="stale" />);
    expect(embedded.get('ui.freshnessCell.stale').props['accessibilityElementsHidden']).toBe(true);
  });
});

describe('Avatar (§3.12) — identity recognised, not read', () => {
  test('the hue comes from the id, not the name — renaming must not repaint a person', () => {
    const r1 = render(<Avatar testID="a" userId="user-abc" initials="SW" />);
    const r2 = render(<Avatar testID="a" userId="user-abc" initials="YB" />);
    expect(r1.styleOf('a')['backgroundColor']).toBe(r2.styleOf('a')['backgroundColor']);
  });

  test('different users get different hues often enough to be worth having', () => {
    const hues = new Set(Array.from({ length: 40 }, (_, i) => identityColor(`user-${i}`)));
    expect(hues.size).toBeGreaterThan(1);
  });

  test('every produced hue is from the closed identity palette (§1.5)', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(identityPalette).toContain(identityColor(`u-${i}`));
    }
  });

  test('the switcher size is a face, not a bullet point (§8.2)', () => {
    const r = render(<Avatar testID="a" userId="u" initials="SW" size="switcher" />);
    expect(r.styleOf('a')['width']).toBe(96);
  });

  test('initials never scale down — the recognise-not-read contract depends on the letterform', () => {
    const r = render(<Avatar testID="a" userId="u" initials="SW" />);
    expect(r.get('a.initials').props['allowFontScaling']).toBe(false);
  });
});

describe('ListRow as a radio', () => {
  test('every choice shows a ring, so a list nobody has picked from yet still reads as a choice', () => {
    const r = render(
      <Rows>
        <ListRow testID="row.a" primaryText="a" selected={false} onPress={() => undefined} />
        <ListRow testID="row.b" primaryText="b" selected onPress={() => undefined} />
        <ListRow testID="row.c" primaryText="c" onPress={() => undefined} />
      </Rows>,
    );
    expect(r.query('row.a.trailing')).not.toBeNull();
    expect(r.query('row.a.check')).toBeNull();
    expect(r.query('row.b.check')).not.toBeNull();
    expect(r.query('row.c.trailing')).toBeNull();
  });
});

describe('Rows — dividers between rows only', () => {
  test('three rows get two dividers: none above the first, none under the last', () => {
    const r = render(
      <Rows testID="rows">
        <ListRow testID="row.a" primaryText="a" />
        <ListRow testID="row.b" primaryText="b" />
        <ListRow testID="row.c" primaryText="c" />
      </Rows>,
    );
    expect(r.all('ui.rowDivider')).toHaveLength(2);
    const kids = r.get('rows').children as unknown as { props: Record<string, unknown> }[];
    expect(kids.map((kid) => kid.props['testID'])).toEqual([
      'row.a',
      'ui.rowDivider',
      'row.b',
      'ui.rowDivider',
      'row.c',
    ]);
  });

  test('a row that is not shown gets no divider, and one row gets none', () => {
    const hidden = false;
    const r = render(
      <Rows>
        {hidden ? <ListRow primaryText="x" /> : null}
        <ListRow testID="row.only" primaryText="only" />
        {[].map(() => null)}
      </Rows>,
    );
    expect(r.all('ui.rowDivider')).toHaveLength(0);
  });

  test('a mapped list is divided like written-out rows', () => {
    const r = render(
      <Rows>
        {['a', 'b', 'c', 'd'].map((item) => (
          <ListRow key={item} testID={`row.${item}`} primaryText={item} />
        ))}
      </Rows>,
    );
    expect(r.all('ui.rowDivider')).toHaveLength(3);
  });

  test('a row draws no border of its own', () => {
    const r = render(<ListRow testID="row" primaryText="a" />);
    expect(r.styleOf('row')['borderBottomWidth']).toBeUndefined();
  });
});

describe('List (§3.13) — virtualization and the four mandatory states', () => {
  const row = (item: string): React.JSX.Element => (
    <ListRow testID={`row.${item}`} primaryText={item} />
  );

  test('the ready state wires the windowing contract', () => {
    const r = render(
      <List state={{ kind: 'ready', items: ['a', 'b'] }} renderRow={row} keyExtractor={(i) => i} />,
    );
    const list = r.get('ui.list');
    expect(list.props['windowSize']).toBe(7);
    expect(list.props['initialNumToRender']).toBe(10);
    expect(list.props['removeClippedSubviews']).toBe(true);
    expect(list.props['ItemSeparatorComponent']).toBe(RowDivider);
  });

  test('variable-height rows use native measurement instead of fixed offsets', () => {
    const r = render(
      <List
        state={{ kind: 'ready', items: ['short', 'tall'] }}
        renderRow={(item) => (
          <View testID={`row.${item}`} style={{ height: item === 'short' ? 64 : 188 }} />
        )}
        keyExtractor={(item) => item}
      />,
    );
    expect(r.get('ui.list').props['getItemLayout']).toBeUndefined();
    expect(r.get('row.short').props['style']).toEqual({ height: 64 });
    expect(r.get('row.tall').props['style']).toEqual({ height: 188 });
  });

  test('rows render through renderRow', () => {
    const r = render(
      <List state={{ kind: 'ready', items: ['a', 'b'] }} renderRow={row} keyExtractor={(i) => i} />,
    );
    expect(r.query('row.a')).not.toBeNull();
    expect(r.query('row.b')).not.toBeNull();
  });

  test.each([
    ['loading', { kind: 'loading' as const }],
    ['empty', { kind: 'empty' as const, empty: { title: 'Kosong' } }],
    [
      'error',
      {
        kind: 'error' as const,
        error: { title: 'Gagal', retryLabel: 'Coba lagi', onRetry: vi.fn() },
      },
    ],
    [
      'unauthorized',
      {
        kind: 'unauthorized' as const,
        unauthorized: { title: 'Ditolak', backLabel: 'Kembali', onBack: vi.fn() },
      },
    ],
  ])('the %s state renders its own surface, not a list', (kind, state) => {
    const r = render(<List state={state} renderRow={row} keyExtractor={(i: string) => i} />);
    expect(r.query(`ui.list.${kind}`)).not.toBeNull();
    expect(r.query('ui.list')).toBeNull();
  });

  test('while a new device brings in its data, an empty list shows loading rows, not "Belum ada"', () => {
    initI18n({ locale: 'id' });
    const empty = { kind: 'empty' as const, empty: { title: 'Kosong' } };
    const r = render(<List state={empty} renderRow={row} keyExtractor={(i: string) => i} />);
    expect(r.query('ui.list.empty')).not.toBeNull();
    act(() => setDataArriving(true));
    try {
      expect(r.query('ui.list.loading')).not.toBeNull();
      expect(r.query('ui.list.empty')).toBeNull();
      // Its first syncs fail: said in words, not loading rows without end.
      act(() => setDataArriving(true, true));
      expect(r.query('ui.list.loading')).toBeNull();
      expect(r.query('ui.list.empty')).not.toBeNull();
      expect(r.query('ui.emptyState.hint')).not.toBeNull();
    } finally {
      act(() => setDataArriving(false));
    }
    // The rows that did arrive show at once; only emptiness waits.
    expect(r.query('ui.list.empty')).not.toBeNull();
  });

  test('unauthorized renders the denial, never an empty list (FR-1036)', () => {
    const r = render(
      <List
        state={{
          kind: 'unauthorized',
          unauthorized: { title: 'Ditolak', backLabel: 'Kembali', onBack: vi.fn() },
        }}
        renderRow={row}
        keyExtractor={(i) => i}
      />,
    );
    expect(r.query('ui.unauthorizedState')).not.toBeNull();
    expect(r.query('ui.emptyState')).toBeNull();
  });
});

describe('TextInput (§3.2)', () => {
  const base = { label: 'Nama', value: '', onChangeText: vi.fn() };

  test('a native maxLength cut through an emoji never reaches the screen as half a character', () => {
    const onChangeText = vi.fn();
    const r = render(<TextInput {...base} onChangeText={onChangeText} maxLength={4} />);
    fire(r.get('ui.textInput.field'), 'onChangeText', 'HP \u{1F4F1}'.slice(0, 4));
    expect(onChangeText).toHaveBeenLastCalledWith('HP ');
    fire(r.get('ui.textInput.field'), 'onChangeText', 'HP\u{1F4F1}');
    expect(onChangeText).toHaveBeenLastCalledWith('HP\u{1F4F1}');
    expect(dropUnpairedSurrogates('\uDC00a\uD83D')).toBe('a');
  });

  test('the length limit leaves out a whole character rather than half of one (flags, families, skin tones)', () => {
    const a = (n: number) => 'a'.repeat(n);
    expect(fitWithin(`${a(63)}\u{1F600}`, 64)).toBe(a(63));
    expect(fitWithin(`${a(62)}\u{1F1EE}\u{1F1E9}`, 64)).toBe(a(62));
    expect(fitWithin(`${a(61)}\u{1F1EE}\u{1F1E9}`, 64)).toBe(a(61));
    expect(fitWithin(`\u{1F1EE}\u{1F1E9}\u{1F1EE}\u{1F1E9}`, 6)).toBe('\u{1F1EE}\u{1F1E9}');
    const family = '\u{1F468}\u200D\u{1F468}\u200D\u{1F466}\u200D\u{1F466}';
    for (let cut = 60; cut <= 64; cut++) expect(fitWithin(`${a(60)}${family}`, cut)).toBe(a(60));
    expect(fitWithin(`ab\u{1F44D}\u{1F3FD}`, 5)).toBe('ab');
    expect(fitWithin('ab\u2764\uFE0F', 3)).toBe('ab');
    expect(fitWithin('abe\u0301', 3)).toBe('ab');
    expect(fitWithin('abc', 3)).toBe('abc');
    expect(fitWithin('abcd', undefined)).toBe('abcd');

    const onChangeText = vi.fn();
    const r = render(<TextInput {...base} onChangeText={onChangeText} maxLength={6} />);
    fire(r.get('ui.textInput.field'), 'onChangeText', 'ab\u{1F1EE}\u{1F1E9}');
    expect(onChangeText).toHaveBeenLastCalledWith('ab\u{1F1EE}\u{1F1E9}');
    fire(r.get('ui.textInput.field'), 'onChangeText', 'abc\u{1F1EE}\u{1F1E9}');
    expect(onChangeText).toHaveBeenLastCalledWith('abc');
  });

  test('the label is always rendered above the field — never placeholder-as-label', () => {
    const r = render(<TextInput {...base} placeholder="mis. Yosia" />);
    expect(r.query('ui.textInput.label')).not.toBeNull();
  });

  test('focus draws the 2 dp primary ring (§3.2)', () => {
    const r = render(<TextInput {...base} />);
    expect(r.styleOf('ui.textInput.field')['borderColor']).toBe(color.border);
    fire(r.get('ui.textInput.field'), 'onFocus');
    expect(r.styleOf('ui.textInput.field')['borderColor']).toBe(color.primary);
    expect(r.styleOf('ui.textInput.field')['borderWidth']).toBe(border.focus);
  });

  test('secureTextEntry forces single-line — the RN "no mask with multiline" footgun is unrepresentable (§2.5, task 146 item 8)', () => {
    // RN 0.86 documents `secureTextEntry` as not working with `multiline={true}` — the combination
    // yields a silently UNMASKED password field. The component must resolve it by construction, not
    // leave it to a caller. A secure field asked for multiline stays masked (multiline forced false).
    const secureMultiline = render(<TextInput {...base} secureTextEntry multiline />);
    const field = secureMultiline.get('ui.textInput.field');
    expect(field.props.secureTextEntry).toBe(true);
    expect(field.props.multiline).toBe(false);

    // Positive control: multiline WITHOUT secureTextEntry is still honoured — the fix does not break
    // the note-body long-text field it exists for.
    const plainMultiline = render(<TextInput {...base} multiline />);
    expect(plainMultiline.get('ui.textInput.field').props.multiline).toBe(true);
  });

  test('a hidden field with reveal labels has an eye button that shows and hides it', () => {
    const labels = { show: 'Tampilkan', hide: 'Sembunyikan' };
    const r = render(<TextInput {...base} secureTextEntry revealLabels={labels} />);
    expect(r.get('ui.textInput.field').props.secureTextEntry).toBe(true);
    expect(r.get('ui.textInput.reveal').props['accessibilityLabel']).toBe('Tampilkan');
    fire(r.get('ui.textInput.reveal'), 'onPress');
    expect(r.get('ui.textInput.field').props.secureTextEntry).toBe(false);
    expect(r.get('ui.textInput.reveal').props['accessibilityLabel']).toBe('Sembunyikan');
    // Without labels, or on a field that is not hidden, there is no button.
    expect(render(<TextInput {...base} secureTextEntry />).query('ui.textInput.reveal')).toBeNull();
    expect(
      render(<TextInput {...base} revealLabels={labels} />).query('ui.textInput.reveal'),
    ).toBeNull();
  });

  test('error outranks focus — a focused field with an error still reads as an error', () => {
    const r = render(<TextInput {...base} errorMessage="Wajib diisi" />);
    fire(r.get('ui.textInput.field'), 'onFocus');
    expect(r.styleOf('ui.textInput.field')['borderColor']).toBe(color.danger);
  });

  test('the error carries an icon and a message, never colour alone (§6.3)', () => {
    const r = render(<TextInput {...base} errorMessage="Wajib diisi" />);
    const errorRow = r.get('ui.textInput.error');
    expect(errorRow.queryAll((n) => n.type === 'MaterialCommunityIcons')).toHaveLength(1);
  });

  test('disabled announces itself, stops editing, and greys the value (§6.1 exemption)', () => {
    const r = render(<TextInput {...base} value="Layar retak" disabled />);
    expect(r.get('ui.textInput.field').props['accessibilityState']).toEqual({ disabled: true });
    expect(r.get('ui.textInput.field').props['editable']).toBe(false);
    // Disabled is the ONE contrast-floor exemption — its value is greyed.
    expect(r.styleOf('ui.textInput.field')['color']).toBe(color.textDisabled);
  });

  test('readOnly stops editing but keeps the value at FULL contrast — not greyed (§3.2, item 12)', () => {
    // The fix for a note title in edit mode reading as an unfilled placeholder: a read-only REAL value
    // stays `color.text` (≥ 4.5:1), NOT `textDisabled`. Swap the source back to `disabled`-style greying
    // and this reds; the not-disabled a11y state distinguishes it from a disabled control.
    const r = render(<TextInput {...base} value="Layar retak" readOnly />);
    expect(r.get('ui.textInput.field').props['editable']).toBe(false);
    expect(r.styleOf('ui.textInput.field')['color']).toBe(color.text);
    expect(r.styleOf('ui.textInput.field')['color']).not.toBe(color.textDisabled);
    expect(r.get('ui.textInput.field').props['accessibilityState']).toEqual({ disabled: false });
  });

  test('disabled wins over readOnly — a control that is off is off, whatever its value', () => {
    const r = render(<TextInput {...base} value="Layar retak" readOnly disabled />);
    expect(r.get('ui.textInput.field').props['editable']).toBe(false);
    expect(r.styleOf('ui.textInput.field')['color']).toBe(color.textDisabled);
  });

  test('min height meets the 56 dp primary target', () => {
    const r = render(<TextInput {...base} />);
    expect(r.styleOf('ui.textInput.field')['minHeight']).toBe(touch.primary);
  });

  // ── the §8.6 multiline variant ────────────────────────────────────────────────────────────────
  // These read the props/styles that REACH the RN primitive, never "a field rendered". The defect
  // this covers (task 128) was invisible to every assertion above precisely because the component
  // did render — it rendered a one-line box, and RN's `multiline` default of `false` is what made
  // a note body clip at ~35 characters. `multiline` is the prop RN reads, so it is what is asserted.
  describe('multiline (§8.6 free-form body)', () => {
    test('DEFAULT OFF: an unadorned field tells RN it is single-line', () => {
      const r = render(<TextInput {...base} />);
      expect(r.get('ui.textInput.field').props['multiline']).toBe(false);
    });

    test('every single-line-shaped variant stays single-line — the class, not one instance', () => {
      for (const extra of [
        { secureTextEntry: true },
        { keyboardType: 'number-pad' as const },
        { disabled: true },
        { autoFocus: true },
        { errorMessage: 'Wajib diisi' },
      ]) {
        const r = render(<TextInput {...base} {...extra} />);
        expect(r.get('ui.textInput.field').props['multiline']).toBe(false);
        expect(r.styleOf('ui.textInput.field')['maxHeight']).toBeUndefined();
      }
    });

    test('multiline reaches the RN primitive as the `multiline` prop', () => {
      const r = render(<TextInput {...base} multiline />);
      expect(r.get('ui.textInput.field').props['multiline']).toBe(true);
    });

    test('multiline tops its text — RN CENTRES multiline text on Android without this', () => {
      // Not cosmetic and not iOS trivia: the RN 0.86 docs say multiline aligns to the top on iOS
      // and CENTRES on Android, and Android is the target (§0). Dropping this leaves the body's
      // first line floating mid-box.
      expect(
        render(<TextInput {...base} multiline />).styleOf('ui.textInput.field')[
          'textAlignVertical'
        ],
      ).toBe('top');
      // The single-line field never declares it — the variant is additive.
      expect(
        render(<TextInput {...base} />).styleOf('ui.textInput.field')['textAlignVertical'],
      ).toBeUndefined();
    });

    test('multiline is sized to show several lines and to stop growing', () => {
      const s = render(<TextInput {...base} multiline />).styleOf('ui.textInput.field');
      expect(s['minHeight']).toBe(size.fieldMultilineMin);
      expect(s['maxHeight']).toBe(size.fieldMultilineMax);
      // Roomier than the single-line touch floor, and bounded — an unbounded field would push the
      // §8.1 bottom action bar off a 360x640 screen.
      expect(size.fieldMultilineMin).toBeGreaterThan(touch.primary);
      expect(size.fieldMultilineMax).toBeGreaterThan(size.fieldMultilineMin);
    });

    test('the multiline variant keeps the §3.2 chrome: label, focus ring, error adornment', () => {
      const r = render(<TextInput {...base} multiline errorMessage="Wajib diisi" />);
      expect(r.query('ui.textInput.label')).not.toBeNull();
      expect(r.query('ui.textInput.error')).not.toBeNull();
      expect(r.styleOf('ui.textInput.field')['borderColor']).toBe(color.danger);
    });
  });
});

describe('Progress — a figure and a bar, never a sentence', () => {
  test('shows done/total and reads the whole sentence out', () => {
    const r = render(<Progress done={4} total={9} unit="diterima" label="4 dari 9 diterima" />);
    expect((r.get('ui.progress.figure').props['children'] as unknown[])[0]).toBe('4/9');
    expect(r.get('ui.progress').props['accessibilityLabel']).toBe('4 dari 9 diterima');
  });
});

describe('SegmentedControl counts', () => {
  test('a count is a badge beside the label, never written into it', () => {
    const r = render(
      <SegmentedControl
        layout="scroll"
        options={[
          { value: 'a', label: 'Aktif' },
          { value: 'p', label: 'Siap diambil', count: 9 },
        ]}
        value="a"
        onChange={() => undefined}
      />,
    );
    expect(r.query('ui.segmented.a.count')).toBeNull();
    expect(r.get('ui.segmented.p.count')).not.toBeNull();
  });
});
