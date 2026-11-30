/**
 * "Batas biaya AI" (docs/ai.md): what AI cost this month against the owner's monthly limits, for the
 * business, each store, each feature and each person. A row opens its limit to change.
 *
 * ONLINE ONLY, like "Karyawan": the month and the limits are the server's, and a save is the
 * server's change; the screen re-reads afterwards, so it never shows an amount the server refused.
 */
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import {
  acceptsAiLimitText,
  aiLimitFieldHint,
  aiLimitsFailure,
  parseAiLimit,
  type AiLimitRow,
  type AiLimitsView,
} from '@bolusi/device/models/ai-limits/model';
import { formatMoney, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  Chip,
  List,
  TextInput,
  color,
  radius,
  space,
  type,
  type ListState,
  Text,
} from '@bolusi/ui';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import type { SurfaceNav } from '../../navigation/surface.js';

export interface AiLimitsScreenProps {
  readonly controls: AiLimitControls;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly reason: StaffAdminFailure }
  | { readonly kind: 'ready'; readonly view: AiLimitsView };

type Item =
  | { readonly kind: 'intro'; readonly key: string }
  | { readonly kind: 'heading'; readonly key: string; readonly text: string }
  | { readonly kind: 'row'; readonly row: AiLimitRow; readonly hint?: string };

/** The month, the business, then each section with its title; an empty section is left out. */
function itemsOf(view: AiLimitsView): readonly Item[] {
  const section = (key: string, title: string, rows: readonly AiLimitRow[]): Item[] =>
    rows.length === 0
      ? []
      : [
          { kind: 'heading', key, text: title },
          ...rows.map((row) => ({ kind: 'row', row }) as const),
        ];
  return [
    { kind: 'intro', key: 'intro' },
    { kind: 'heading', key: 'month', text: view.month },
    ...(view.business === null
      ? []
      : [{ kind: 'row', row: view.business, hint: t('auth.aiLimits.businessHint') } as const]),
    // A store owner sees only their stores: under the month, with no title of their own.
    ...(view.business === null
      ? view.stores.map((row) => ({ kind: 'row', row }) as const)
      : section('stores', t('auth.aiLimits.stores'), view.stores)),
    ...section('features', t('auth.aiLimits.features'), view.features),
    ...section('people', t('auth.aiLimits.people'), view.people),
  ];
}

export function AiLimitsScreen({
  controls,
  onClose,
  onRegisterSurfaceNav,
}: AiLimitsScreenProps): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [editing, setEditing] = useState<AiLimitRow | null>(null);
  const { note: done, say } = useDoneNote();

  const latestLoad = useLatestCallback(controls.load);
  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', view: await latestLoad() });
    } catch (error) {
      setLoaded({ kind: 'error', reason: staffAdminFailure(error) });
    }
  }, [latestLoad]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const back = (): void => {
    if (editing !== null) setEditing(null);
    else onClose();
  };
  const latestBack = useLatestCallback(back);
  useEffect(() => {
    if (onRegisterSurfaceNav === undefined) return undefined;
    onRegisterSurfaceNav({
      handleBack: () => {
        latestBack();
        return true;
      },
      requestLeave: (proceed) => proceed(),
    });
    return () => onRegisterSurfaceNav(null);
  }, [onRegisterSurfaceNav, latestBack]);

  if (editing !== null) {
    return (
      <LimitForm
        key={editing.key}
        target={editing}
        onBack={() => setEditing(null)}
        onSave={async (monthlyRp) => {
          await controls.set(editing, monthlyRp);
          await reload();
          setEditing(null);
          say(
            t(monthlyRp === null ? 'auth.aiLimits.removed' : 'auth.aiLimits.saved', {
              title: editing.title,
            }),
          );
        }}
      />
    );
  }

  const listState: ListState<Item> =
    loaded.kind === 'loading'
      ? { kind: 'loading' }
      : loaded.kind === 'error'
        ? {
            kind: 'error',
            error: {
              ...(loaded.reason === 'offline'
                ? {
                    title: t('auth.aiLimits.offlineTitle'),
                    hint: t('auth.aiLimits.offlineHint'),
                    offline: true,
                  }
                : { title: aiLimitsFailure(loaded.reason) }),
              retryLabel: t('core.action.retry'),
              onRetry: () => {
                setLoaded({ kind: 'loading' });
                void reload();
              },
            },
          }
        : { kind: 'ready', items: itemsOf(loaded.view) };

  return (
    <AppShell
      title={t('auth.aiLimits.title')}
      titleVariant="detail"
      onBack={back}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="ai-limits-no-avatar" />}
      banner={
        done === null ? undefined : (
          <Banner
            variant="info"
            message={done}
            onDismiss={() => say(null)}
            testID="ai-limits-notice"
          />
        )
      }
      testID="ai-limits-screen"
    >
      <View style={styles.list}>
        <List
          state={listState}
          keyExtractor={(item) => (item.kind === 'row' ? item.row.key : item.key)}
          renderRow={(item) =>
            item.kind === 'intro' ? (
              <Text style={styles.intro}>{t('auth.aiLimits.intro')}</Text>
            ) : item.kind === 'heading' ? (
              <Text
                style={styles.heading}
                accessibilityRole="header"
                testID={`ai-limits-heading-${item.key}`}
              >
                {item.text}
              </Text>
            ) : (
              <LimitRowView
                row={item.row}
                hint={item.hint}
                onPress={() => {
                  say(null);
                  setEditing(item.row);
                }}
              />
            )
          }
          testID="ai-limits-list"
        />
      </View>
    </AppShell>
  );
}

/**
 * One limit: its name with how it stands beside it, what is spent (the figure first), a bar of how
 * much of the limit that is, and the business's note. The whole row opens the limit.
 */
function LimitRowView({
  row,
  hint,
  onPress,
}: {
  readonly row: AiLimitRow;
  readonly hint: string | undefined;
  readonly onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}, ${row.usedText}, ${row.ofText}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
      testID={`ai-limits-row-${row.key}`}
    >
      <View style={styles.nameLine}>
        <Text style={styles.name}>{row.name}</Text>
        {row.levelText === null ? null : (
          <Chip
            label={row.levelText}
            icon={row.level === 'stopped' ? 'error' : 'warning'}
            tone={row.level === 'stopped' ? 'danger' : 'warning'}
          />
        )}
      </View>
      <Text style={styles.amounts}>
        <Text style={styles.used}>{row.usedText}</Text>
        {` ${row.ofText}`}
      </Text>
      {row.share === null ? null : (
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              row.level === 'stopped'
                ? styles.fillStopped
                : row.level === 'cheaper'
                  ? styles.fillCheaper
                  : null,
              { width: `${Math.round(row.share * 100)}%` as `${number}%` },
            ]}
          />
        </View>
      )}
      {hint === undefined ? null : <Text style={styles.hint}>{hint}</Text>}
    </Pressable>
  );
}

function LimitForm({
  target,
  onBack,
  onSave,
}: {
  readonly target: AiLimitRow;
  readonly onBack: () => void;
  /** REJECTS with a `StaffAdminError`. */
  readonly onSave: (monthlyRp: number | null) => Promise<void>;
}): React.JSX.Element {
  const [text, setText] = useState(target.limitRp === null ? '' : String(target.limitRp));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const value = parseAiLimit(text);
  const save = (): void => {
    if (busy) return;
    if (value === target.limitRp) {
      onBack();
      return;
    }
    setBusy(true);
    setFailure(null);
    onSave(value).catch((error: unknown) => {
      setBusy(false);
      setFailure(staffAdminFailure(error));
    });
  };
  return (
    <AppShell
      scrollable
      title={target.title}
      titleVariant="detail"
      onBack={() => {
        if (!busy) onBack();
      }}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="ai-limits-no-avatar" />}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={aiLimitsFailure(failure)}
            testID="ai-limits-failure"
          />
        )
      }
      bottomAction={
        <Button
          label={t('auth.aiLimits.save')}
          onPress={save}
          busy={busy}
          testID="ai-limits-save"
        />
      }
      testID="ai-limits-form"
    >
      <View style={styles.form}>
        <Text style={styles.spent}>
          {t('auth.aiLimits.usedThisMonth', { spent: formatMoney(target.spentRp) })}
        </Text>
        <View>
          <TextInput
            label={t('auth.aiLimits.field')}
            // Shown as money while typing ("Rp 50.000"), so there is nothing to read back.
            value={value === null ? '' : formatMoney(value)}
            onChangeText={(next) => {
              if (busy || !acceptsAiLimitText(next)) return;
              setFailure(null);
              setText(next.replace(/\D/g, ''));
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            disabled={busy}
            testID="ai-limits-amount"
          />
          <Text style={styles.hint}>{aiLimitFieldHint(target)}</Text>
        </View>
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, marginHorizontal: -space.lg },
  intro: {
    ...type.body,
    color: color.textMuted,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  heading: {
    ...type.bodyBold,
    color: color.text,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.xs,
  },
  row: {
    gap: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: color.surface,
  },
  rowPressed: { backgroundColor: color.surfaceAlt },
  nameLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  name: { ...type.bodyBold, color: color.text, flexShrink: 1 },
  amounts: { ...type.bodySm, color: color.textMuted },
  used: { ...type.bodySm, color: color.text, fontWeight: '600' },
  spent: { ...type.body, color: color.textMuted },
  track: {
    height: 6,
    marginTop: space.xs,
    borderRadius: radius.full,
    backgroundColor: color.border,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.full, backgroundColor: color.primary },
  fillCheaper: { backgroundColor: color.warning },
  fillStopped: { backgroundColor: color.danger },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  form: { paddingTop: space.md, gap: space.lg },
});
