// Barang on the counter PC: the parts list, and the two places it leads to for those who keep it,
// the categories page, the sheet for entering many items at once and the Olsera import. Each is a page of its own
// with a way back; the list's search, filters and page wait for the person's return.
import { useEffect, useRef, useState } from 'react';

import { WithPurchasing, type PurchasingRuntime } from '../../purchasing/runtime.js';
import { useOnChange } from '../../screen-kit/index.js';
import { BulkAddPage } from './bulk.js';
import { CategoriesPage } from './categories.js';
import type { RegisterLeaveGuard } from './leave-guard.js';
import { OlseraImportPage } from './OlseraImport.js';
import { PriceSheetPage } from './prices.js';
import { usePriceSheetList, type PricedItem } from '../price-sheet.js';
import { PartsPage, type PartsPageProps, type PartsView } from './PartsPage.js';

export interface PartsSectionProps {
  /** Belanja beside Barang: null for whoever has none here, so no mount forgets it. */
  readonly purchasing: PurchasingRuntime | null;
  /** Where the list sits when Barang has sections (Barang › Stok). */
  readonly place?: PartsPageProps['place'];
  readonly view: PartsView;
  readonly onViewChange: (view: PartsView) => void;
  /** The app asks this before it leaves Barang, so a sheet being filled is not lost. */
  readonly onRegisterLeaveGuard?: RegisterLeaveGuard | undefined;
  /** Goes up each time Stok is chosen while Barang is open: back to the list. */
  readonly home?: number | undefined;
  /** A part to open, such as one Beranda asks a price for; each new request opens it again. */
  readonly openPart?: PartsPageProps['openPart'];
  readonly openRecord?: PartsPageProps['openRecord'];
  readonly onOrderLow?: PartsPageProps['onOrderLow'];
}

type View =
  | 'list'
  | 'categories'
  | 'bulk'
  | 'olsera'
  /** Ubah harga for these items, the first of more when the view holds that many. */
  | { readonly prices: readonly PricedItem[]; readonly more: boolean };

export function PartsSection({ purchasing, ...props }: PartsSectionProps): React.JSX.Element {
  return (
    <WithPurchasing runtime={purchasing}>
      <PartsPages {...props} />
    </WithPurchasing>
  );
}

function PartsPages({
  place,
  view: listView,
  onViewChange,
  onRegisterLeaveGuard,
  home,
  openPart,
  openRecord,
  onOrderLow,
}: Omit<PartsSectionProps, 'purchasing'>): React.JSX.Element {
  const [view, setView] = useState<View>('list');
  useOnChange(() => {
    if (openPart !== undefined) setView('list');
  }, [openPart]);
  useEffect(() => setView('list'), [home]);
  const back = (): void => setView('list');
  const pricesShown = useRef(new Set<string>()).current;
  const priceList = usePriceSheetList();
  if (typeof view === 'object' && priceList !== null) {
    return (
      <PriceSheetPage
        items={view.prices}
        more={view.more}
        list={priceList}
        onBack={back}
        onSaved={() => {
          for (const item of view.prices) pricesShown.add(item.id);
          back();
        }}
        onRegisterLeaveGuard={onRegisterLeaveGuard}
      />
    );
  }
  switch (view) {
    case 'categories':
      return <CategoriesPage onBack={back} />;
    case 'bulk':
      return <BulkAddPage onBack={back} onRegisterLeaveGuard={onRegisterLeaveGuard} />;
    case 'olsera':
      return <OlseraImportPage onBack={back} onRegisterLeaveGuard={onRegisterLeaveGuard} />;
    default:
      return (
        <PartsPage
          place={place}
          view={listView}
          onViewChange={onViewChange}
          onOpenCategories={() => setView('categories')}
          onBulkAdd={() => setView('bulk')}
          onImportOlsera={() => setView('olsera')}
          onPrices={priceList === null ? undefined : (prices, more) => setView({ prices, more })}
          pricesShown={pricesShown}
          openPart={openPart}
          openRecord={openRecord}
          onOrderLow={onOrderLow}
        />
      );
  }
}
