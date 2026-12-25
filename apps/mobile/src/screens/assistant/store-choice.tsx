/**
 * Which store Beranda's pages count: every store, or one. A few stand as pills over the page; more
 * than a glance can take fold into one chip that opens them as rows, as the PC's switch does.
 */
import { t } from '@bolusi/i18n';
import { ActionChip, ListRow, Rows, SegmentedControl, Sheet } from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/** The most stores shown as pills beside "Semua toko". */
export const STORE_PILLS_MAX = 3;

export function useStoreChoice({
  stores,
  storeId,
  setStoreId,
  allLabel = t('auth.overview.allStores'),
  pills = true,
  testID,
}: {
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  /** The one store counted; null for every store. */
  readonly storeId: string | null;
  readonly setStoreId: (storeId: string | null) => void;
  readonly allLabel?: string | undefined;
  /** False where the chip stands beside others (Laporan's period), however few the stores. */
  readonly pills?: boolean | undefined;
  /** The page's own: `<testID>-store` is the switch, `<testID>-stores` the sheet. */
  readonly testID: string;
}): {
  /** On the page; null with one store or none to choose from. */
  readonly control: ReactNode;
  /** For the page's `overlay`; null while closed. */
  readonly sheet: ReactNode;
} {
  const [open, setOpen] = useState(false);
  const choices = [{ id: '', name: allLabel }, ...stores];
  const choose = (id: string): void => setStoreId(id === '' ? null : id);
  if (stores.length < 2) return { control: null, sheet: null };
  if (pills && stores.length <= STORE_PILLS_MAX) {
    return {
      control: (
        <SegmentedControl
          options={choices.map((store) => ({ value: store.id, label: store.name }))}
          value={storeId ?? ''}
          onChange={choose}
          layout="scroll"
          size="compact"
          testID={`${testID}-store`}
        />
      ),
      sheet: null,
    };
  }
  const chip = (
    <ActionChip
      label={stores.find((store) => store.id === storeId)?.name ?? allLabel}
      icon="store"
      active={storeId !== null}
      onPress={() => setOpen(true)}
      testID={`${testID}-store`}
    />
  );
  return {
    // As wide as its words, where the page would stretch it.
    control: pills ? <View style={styles.chip}>{chip}</View> : chip,
    sheet: !open ? null : (
      <Sheet
        title={t('auth.overview.storeLabel')}
        closeLabel={t('core.action.close')}
        onClose={() => setOpen(false)}
        testID={`${testID}-stores`}
      >
        <Rows>
          {choices.map((store) => (
            <ListRow
              key={store.id}
              primaryText={store.name}
              selected={(storeId ?? '') === store.id}
              onPress={() => {
                setOpen(false);
                choose(store.id);
              }}
              testID={`${testID}-store-${store.id || 'all'}`}
            />
          ))}
        </Rows>
      </Sheet>
    ),
  };
}

const styles = StyleSheet.create({ chip: { flexDirection: 'row' } });
