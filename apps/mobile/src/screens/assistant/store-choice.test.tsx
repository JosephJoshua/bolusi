/** Beranda's stores: pills while a glance takes them in, one chip with a sheet once there are more. */
import { useState } from 'react';
import { View } from 'react-native';
import { expect, test } from 'vitest';

import { press, render } from '../../../test/repair-support.js';
import { STORE_PILLS_MAX, useStoreChoice } from './store-choice.js';

const storesOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `s-${i + 1}`, name: `Toko ${i + 1}` }));

function Page({ count }: { readonly count: number }): React.JSX.Element {
  const [storeId, setStoreId] = useState<string | null>(null);
  const { control, sheet } = useStoreChoice({
    stores: storesOf(count),
    storeId,
    setStoreId,
    allLabel: 'Semua toko',
    testID: 'page',
  });
  return (
    <View testID={`counts-${storeId ?? 'all'}`}>
      {control}
      {sheet}
    </View>
  );
}

test('a few stores stand as pills', async () => {
  const r = render(<Page count={STORE_PILLS_MAX} />);
  for (const store of storesOf(STORE_PILLS_MAX)) r.get(`page-store.${store.id}`);
  await press(r, 'page-store.s-2');
  r.get('counts-s-2');
});

test('14 stores are one chip that opens them all as rows', async () => {
  const r = render(<Page count={14} />);
  expect(r.query('page-store.s-1')).toBeNull();
  expect(r.query('page-stores')).toBeNull();
  await press(r, 'page-store');
  for (const store of storesOf(14)) r.get(`page-store-${store.id}`);
  await press(r, 'page-store-s-14');
  r.get('counts-s-14');
  expect(r.query('page-stores')).toBeNull();
  await press(r, 'page-store');
  await press(r, 'page-store-all');
  r.get('counts-all');
});

test('one store leaves nothing to choose', () => {
  expect(render(<Page count={1} />).query('page-store')).toBeNull();
});
