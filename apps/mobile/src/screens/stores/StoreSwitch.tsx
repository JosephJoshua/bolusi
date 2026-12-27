/**
 * The store switch on Perlu dicek and Kas (a store visit, owner decision 2026-12-09): an owner of
 * several stores opens another one's requests and checks from this phone, and comes back. A button
 * in the header opens the stores in a sheet; while another store is open, a banner in the place's
 * fixed slot says so with the way back. The rules live in screen-kit `useStoreSwitch`.
 */
import { t } from '@bolusi/i18n';
import { useStoreSwitch, type StoreVisits } from '@bolusi/modules/screen-kit';
import {
  Banner,
  Icon,
  ListRow,
  LoadingState,
  Rows,
  Sheet,
  color,
  size,
  space,
  touch,
} from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

/** The header's button, beside the person's avatar. */
export function StoreSwitchButton({
  onPress,
}: {
  readonly onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      testID="stores.switch"
      accessibilityRole="button"
      accessibilityLabel={t('core.stores.switch')}
      onPress={onPress}
      style={styles.button}
    >
      <Icon name="store" size={size.iconInline} color={color.textMuted} />
    </Pressable>
  );
}

/** The stores to open: this device's own first, the one shown marked. */
export function StoreSwitchSheet({
  visits,
  onClose,
}: {
  readonly visits: StoreVisits;
  readonly onClose: () => void;
}): React.JSX.Element {
  const stores = useStoreSwitch(visits, onClose);
  return (
    <Sheet
      title={t('core.stores.pick')}
      subtitle={t('core.stores.visitHint')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="stores.sheet"
    >
      {stores.problem === null ? null : (
        <View style={styles.problem}>
          <Banner
            variant={stores.problem === 'offline' ? 'warning' : 'danger'}
            message={t(stores.problem === 'offline' ? 'core.stores.offline' : 'core.stores.failed')}
            testID="stores.problem"
          />
        </View>
      )}
      {stores.list.status === 'loading' ? (
        <LoadingState variant="spinner" />
      ) : (
        <Rows style={styles.rows}>
          {stores.list.stores.map((store) => (
            <ListRow
              key={store.id}
              primaryText={store.name}
              secondaryText={
                stores.opening === store.id
                  ? t('core.stores.opening')
                  : store.id === visits.home.id
                    ? t('core.stores.here')
                    : store.closed === true
                      ? t('core.stores.closed')
                      : undefined
              }
              selected={store.id === stores.current.id}
              onPress={stores.opening === null ? () => stores.choose(store) : undefined}
              testID={`stores.store.${store.id}`}
            />
          ))}
        </Rows>
      )}
    </Sheet>
  );
}

/** Another store is open: said in the place's banner slot for as long as it is, with the way back. */
export function VisitBanner({
  visits,
}: {
  readonly visits: StoreVisits;
}): React.JSX.Element | null {
  if (visits.visiting === null) return null;
  return (
    <Banner
      variant="info"
      icon="store"
      message={t(
        visits.visiting.closed === true ? 'core.stores.visitingClosed' : 'core.stores.visiting',
        { store: visits.visiting.name },
      )}
      actionLabel={t('core.stores.back')}
      onAction={() => void visits.leave()}
      testID="stores.visiting"
    />
  );
}

const styles = StyleSheet.create({
  button: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  problem: { marginBottom: space.md },
  // The rows run to the sheet's edges, as a list does.
  rows: { marginHorizontal: -space.lg },
});
