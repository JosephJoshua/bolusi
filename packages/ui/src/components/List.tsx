/** Virtualized list with shared loading, empty, error and unauthorized states.
 * Rows may have different heights; let FlatList measure them instead of supplying guessed offsets.
 */
import { t } from '@bolusi/i18n';
import { useCallback, type ReactElement, type RefObject } from 'react';
import { FlatList, ScrollView, StyleSheet, View, type ListRenderItem } from 'react-native';

import { useDataArriving, useDataStalled } from '../arrival.js';
import { useCoached } from '../coach.js';
import { pullControl, usePullRefresh } from '../shell/pull-refresh.js';
import { RevealProvider, useRevealingList } from '../shell/keyboard.js';
import { EmptyState, type EmptyStateProps } from './EmptyState.js';
import { ErrorState, type ErrorStateProps } from './ErrorState.js';
import { LoadingState } from './LoadingState.js';
import { RowDivider } from './Rows.js';
import { space } from '../tokens.js';
import { UnauthorizedState, type UnauthorizedStateProps } from './UnauthorizedState.js';

/**
 * The §5 mandatory states, as data. `unauthorized` is a first-class member precisely because
 * FR-1036 forbids rendering a denial as an empty list.
 */
export type ListState<TItem> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'empty'; readonly empty: EmptyStateProps }
  | { readonly kind: 'error'; readonly error: ErrorStateProps }
  | { readonly kind: 'unauthorized'; readonly unauthorized: UnauthorizedStateProps }
  | { readonly kind: 'ready'; readonly items: readonly TItem[] };

export interface ListProps<TItem> {
  readonly state: ListState<TItem>;
  /** Keep it stable (`useCallback`) and the rows memoized, or every screen render redraws them all. */
  readonly renderRow: (item: TItem) => ReactElement;
  readonly keyExtractor: (item: TItem) => string;
  /** Cursor pagination (04 §6 `nextCursor`). Omit when there is no further page. */
  readonly onEndReached?: (() => void) | undefined;
  /**
   * The rows reach through the screen gutter (edge to edge, text on the column's edge), so the
   * dividers between them do too.
   */
  readonly edgeToEdge?: boolean | undefined;
  /**
   * What heads the rows (a month and its column label) and scrolls away with them, so a row scrolled
   * under it is never read as part of it. Shown over the empty, error and other states too.
   */
  readonly header?: ReactElement | null | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // A state taller than the room left (a large font, a long name) scrolls instead of spilling over
  // the search above it and under the bottom bar.
  stateContent: { flexGrow: 1 },
  // A scroller clips what reaches past it, so an edge-to-edge list widens itself through the gutter
  // and pads its content back: rows pulled out by the gutter then reach the screen's edges.
  edge: { marginHorizontal: -space.lg },
  edgeContent: { paddingHorizontal: space.lg },
});

function EdgeDivider(): React.JSX.Element {
  return <RowDivider edgeToEdge />;
}

/** §7 windowing config for the 2 GB target — written once, here, so no screen has to know it. */
const WINDOW_SIZE = 7;
const INITIAL_NUM_TO_RENDER = 10;

export function List<TItem>({
  state,
  renderRow,
  keyExtractor,
  onEndReached,
  edgeToEdge = false,
  header = null,
  testID = 'ui.list',
}: ListProps<TItem>): React.JSX.Element {
  // Stable while `renderRow` is, so a screen re-render with the same items re-renders no rows.
  const renderItem = useCallback<ListRenderItem<TItem>>(({ item }) => renderRow(item), [renderRow]);
  // A lesson brings the row it points at into sight.
  const coached = useCoached();
  const reveal = useRevealingList();
  const refreshControl = pullControl(usePullRefresh());
  // A new device's first sync is still bringing the rows: an empty list then is loading, not news.
  const arriving = useDataArriving();
  const stalled = useDataStalled();
  const shown: ListState<TItem> =
    state.kind !== 'empty' || !arriving
      ? state
      : stalled
        ? {
            kind: 'empty',
            empty: { title: t('sync.firstSync.stalled'), hint: t('sync.firstSync.stalledHint') },
          }
        : { kind: 'loading' };
  switch (shown.kind) {
    case 'loading':
      return (
        <View testID={`${testID}.loading`} style={styles.root}>
          {header}
          <LoadingState variant="skeleton" />
        </View>
      );
    case 'empty':
      return (
        <ScrollView
          testID={`${testID}.empty`}
          style={styles.root}
          contentContainerStyle={styles.stateContent}
          refreshControl={refreshControl}
        >
          {header}
          <EmptyState {...shown.empty} />
        </ScrollView>
      );
    case 'error':
      return (
        <ScrollView
          testID={`${testID}.error`}
          style={styles.root}
          contentContainerStyle={styles.stateContent}
          refreshControl={refreshControl}
        >
          {header}
          <ErrorState {...shown.error} />
        </ScrollView>
      );
    case 'unauthorized':
      return (
        <ScrollView
          testID={`${testID}.unauthorized`}
          style={styles.root}
          contentContainerStyle={styles.stateContent}
          refreshControl={refreshControl}
        >
          {header}
          <UnauthorizedState {...shown.unauthorized} />
        </ScrollView>
      );
    case 'ready': {
      const list = (
        <FlatList
          ref={reveal.listRef as RefObject<FlatList<TItem> | null>}
          onScroll={coached ? reveal.onScroll : undefined}
          scrollEventThrottle={16}
          testID={testID}
          refreshControl={refreshControl}
          style={[styles.root, edgeToEdge ? styles.edge : null]}
          contentContainerStyle={edgeToEdge ? styles.edgeContent : undefined}
          ListHeaderComponent={header}
          data={shown.items as TItem[]}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          ItemSeparatorComponent={edgeToEdge ? EdgeDivider : RowDivider}
          windowSize={WINDOW_SIZE}
          initialNumToRender={INITIAL_NUM_TO_RENDER}
          // Android-only win on the §0 target: detaches offscreen views from the native hierarchy.
          removeClippedSubviews
          onEndReached={onEndReached}
          onEndReachedThreshold={0.5}
        />
      );
      return coached ? <RevealProvider port={reveal.port}>{list}</RevealProvider> : list;
    }
  }
}
