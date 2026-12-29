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
  aiLimitsFailure,
  type AiLimitRow,
  type AiLimitsView,
} from '@bolusi/device/models/ai-limits/model';
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Chip,
  List,
  Rows,
  Section,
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
import { AiLimitForm } from './AiLimitForm.js';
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

interface Group {
  readonly key: string;
  readonly title: string;
  readonly note?: string;
  readonly rows: readonly (AiLimitRow & { readonly hint?: string })[];
}

/** The month with the business, then each section with its title; an empty section is left out. */
function groupsOf(view: AiLimitsView): readonly Group[] {
  const month = { key: 'month', title: view.month, note: t('auth.aiLimits.intro') };
  return [
    // A store owner sees only their stores: under the month, with no title of their own.
    view.business === null
      ? { ...month, rows: view.stores }
      : { ...month, rows: [{ ...view.business, hint: t('auth.aiLimits.businessHint') }] },
    ...(view.business === null
      ? []
      : [{ key: 'stores', title: t('auth.aiLimits.stores'), rows: view.stores }]),
    { key: 'features', title: t('auth.aiLimits.features'), rows: view.features },
    { key: 'people', title: t('auth.aiLimits.people'), rows: view.people },
  ].filter((group) => group.key === 'month' || group.rows.length > 0);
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
      <AiLimitForm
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

  const listState: ListState<readonly Group[]> =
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
        : { kind: 'ready', items: [groupsOf(loaded.view)] };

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
          keyExtractor={() => 'groups'}
          // One item: the page's sections, spaced as on every other page, not a list's rows.
          renderRow={(groups) => (
            <View style={styles.groups}>
              {groups.map((group, index) => (
                <Section
                  key={group.key}
                  title={group.title}
                  note={group.note}
                  first={index === 0}
                  testID={`ai-limits-heading-${group.key}`}
                >
                  <Rows>
                    {group.rows.map(({ hint, ...row }) => (
                      <LimitRowView
                        key={row.key}
                        row={row}
                        hint={hint}
                        onPress={() => {
                          say(null);
                          setEditing(row);
                        }}
                      />
                    ))}
                  </Rows>
                </Section>
              ))}
            </View>
          )}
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

const styles = StyleSheet.create({
  list: { flex: 1, marginHorizontal: -space.lg },
  groups: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  row: {
    gap: space.xs,
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: color.surface,
  },
  rowPressed: { backgroundColor: color.surfaceAlt },
  nameLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  name: { ...type.name, color: color.text, flexShrink: 1 },
  amounts: { ...type.bodySm, color: color.textMuted },
  used: { ...type.name, color: color.text },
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
});
