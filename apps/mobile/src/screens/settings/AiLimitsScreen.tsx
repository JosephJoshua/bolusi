/**
 * "Batas biaya AI" (docs/ai.md): what AI cost the business this month against its one monthly limit,
 * and where that went. The limit opens to change.
 *
 * ONLINE ONLY, like "Karyawan": the month and the limit are the server's, and a save is the
 * server's change; the screen re-reads afterwards, so it never shows an amount the server refused.
 */
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import {
  aiLimitSaved,
  aiLimitsFailure,
  type AiLimitsView,
} from '@bolusi/device/models/ai-limits/model';
import { t } from '@bolusi/i18n';
import {
  AmountRow,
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

export function AiLimitsScreen({
  controls,
  onClose,
  onRegisterSurfaceNav,
}: AiLimitsScreenProps): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [editing, setEditing] = useState(false);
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
    if (editing) setEditing(false);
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

  if (editing && loaded.kind === 'ready') {
    return (
      <AiLimitForm
        view={loaded.view}
        onBack={() => setEditing(false)}
        onSave={async (monthlyRp) => {
          await controls.set(monthlyRp);
          await reload();
          setEditing(false);
          say(aiLimitSaved(monthlyRp));
        }}
      />
    );
  }

  const listState: ListState<AiLimitsView> =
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
        : { kind: 'ready', items: [loaded.view] };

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
          keyExtractor={() => 'month'}
          // One item: the page's sections, spaced as on every other page, not a list's rows.
          renderRow={(view) => (
            <View style={styles.groups}>
              <Section
                title={view.month}
                note={t('auth.aiLimits.intro')}
                first
                testID="ai-limits-month"
              >
                <Rows>
                  <LimitRow
                    view={view}
                    onPress={() => {
                      say(null);
                      setEditing(true);
                    }}
                  />
                </Rows>
              </Section>
              {view.groups.map((group) => (
                <Section
                  key={group.key}
                  title={group.title}
                  testID={`ai-limits-spent-${group.key}`}
                >
                  <Rows>
                    {group.rows.map((row, index) => (
                      <AmountRow
                        key={index}
                        label={row.name}
                        value={row.spentText}
                        testID={`ai-limits-spent-${group.key}-${index}`}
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
 * The limit: what is spent (the figure first), how it stands, and a bar of how much of the limit
 * that is. The whole row opens it.
 */
function LimitRow({
  view,
  onPress,
}: {
  readonly view: AiLimitsView;
  readonly onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${view.usedText}, ${view.ofText}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
      testID="ai-limits-limit"
    >
      <View style={styles.head}>
        <Text style={styles.used}>{view.usedText}</Text>
        <Text style={styles.change}>{t('auth.aiLimits.edit')}</Text>
      </View>
      <Text style={styles.of}>{view.ofText}</Text>
      {view.levelText === null ? null : (
        <Chip
          label={view.levelText}
          icon={view.level === 'stopped' ? 'error' : 'warning'}
          tone={view.level === 'stopped' ? 'danger' : 'warning'}
        />
      )}
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            view.level === 'stopped'
              ? styles.fillStopped
              : view.level === 'cheaper'
                ? styles.fillCheaper
                : null,
            { width: `${Math.round(view.share * 100)}%` as `${number}%` },
          ]}
        />
      </View>
      <Text style={styles.hint}>{t('auth.aiLimits.hint')}</Text>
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
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: space.sm },
  used: { ...type.title, color: color.text, flexGrow: 1 },
  change: { ...type.bodySm, fontWeight: '600', color: color.primary },
  of: { ...type.bodySm, color: color.textMuted },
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
