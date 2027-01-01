// "Cek harga" in Barang on the counter PC: type a name or a phone, or scan a code, and each product
// shows its stock (every colour's, for a product with options) and a column per price category,
// the category picked marked. Read only; nothing here changes stock or prices.
import { formatMoney, t } from '@bolusi/i18n';
import {
  Button,
  PageHeader,
  SearchField,
  Segmented,
  StatePanel,
  type Crumb,
  useBoxWidth,
} from '@bolusi/ui-web';
import { Plus, Tags } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useSettledValue } from '../../screen-kit/index.js';
import { QueryPanel, useScanner } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import { stockText } from '../labels.js';
import { usePriceCheck, type CheckedProduct } from '../price-check.js';
import { ConsignedMark } from './ConsignedMark.js';

/** The widths of the stock and price columns, and the least a name needs beside them. */
const STOCK_PX = 240;
const PRICE_PX = 132;
const NAME_PX = 200;

const testId = 'inventory.desk.priceCheck';

export interface PriceCheckPageProps {
  /** Its place above it (Barang › Cek harga). */
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  /** Opens Barang to fill it, for whoever may add items; offered while it holds none. */
  readonly onFillItems?: (() => void) | undefined;
}

export function PriceCheckPage({ place, onFillItems }: PriceCheckPageProps): React.JSX.Element {
  const [text, setText] = useState('');
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const [paging, setPaging] = useState({ key: '', pages: 1 });
  const pages = paging.key === searchText ? paging.pages : 1;
  const [marked, setMarked] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const check = usePriceCheck(searchText, pages, marked, retry);
  const shown = marked ?? check.categories[0]?.id ?? null;
  const searchRef = useRef<HTMLInputElement>(null);
  // Where the prices leave a name no room, the marked category's stands alone: "Harga untuk" over
  // the list picks another.
  const listRef = useRef<HTMLDivElement>(null);
  const width = useBoxWidth(listRef);
  const room = width === 0 || width >= STOCK_PX + NAME_PX + PRICE_PX * check.categories.length;
  const columns = room ? check.categories : check.categories.filter(({ id }) => id === shown);

  // A scanned code takes the place of what was looked up before, and the next one takes its place.
  const [scans, setScans] = useState(0);
  useEffect(() => {
    if (scans > 0) searchRef.current?.select();
  }, [scans]);
  useScanner({
    page: searchRef,
    search: searchRef,
    onScan: (code) => {
      setText(code);
      setScans((count) => count + 1);
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader title={place.title} trail={place.trail} trailLabel={t('core.nav.trail')}>
        <SearchField
          ref={searchRef}
          value={text}
          onChange={setText}
          placeholder={ti('inventory.priceCheck.search')}
          label={t('core.action.search')}
          clearLabel={ti('inventory.list.clearSearch')}
          shortcut="/"
          onEnter={() => searchRef.current?.select()}
          autoFocus
          className="w-full max-w-[520px]"
          testId={`${testId}.search`}
        />
      </PageHeader>
      <div ref={listRef} className="min-h-0 flex-1 scroll-pane-6 pb-6">
        {check.categories.length > 1 && shown !== null ? (
          <div className="flex items-center gap-2 pb-3">
            <span className="text-small text-text-muted">
              {ti('inventory.priceCheck.priceFor')}
            </span>
            <Segmented
              options={check.categories.map((category) => ({
                value: category.id,
                label: category.name,
              }))}
              value={shown}
              onChange={setMarked}
              label={ti('inventory.priceCheck.priceFor')}
              size="sm"
              testId={`${testId}.marked`}
            />
          </div>
        ) : null}
        <QueryPanel query={check.query} onRetry={() => setRetry((n) => n + 1)}>
          {(products) =>
            products.length === 0 ? (
              <StatePanel
                icon={Tags}
                title={
                  searchText === ''
                    ? ti('inventory.list.emptyTitle')
                    : ti('inventory.list.noMatches')
                }
                action={
                  searchText === '' && onFillItems !== undefined ? (
                    <Button
                      label={ti('inventory.list.fill')}
                      icon={Plus}
                      onClick={onFillItems}
                      data-testid={`${testId}.fillItems`}
                    />
                  ) : undefined
                }
              />
            ) : (
              <>
                <table
                  className="w-full table-fixed border-collapse text-left"
                  data-testid={`${testId}.table`}
                >
                  <colgroup>
                    <col />
                    <col className="w-[240px]" />
                    {columns.map((category) => (
                      <col key={category.id} className="w-[132px]" />
                    ))}
                  </colgroup>
                  <thead>
                    <tr className="border-b border-border text-small text-text-muted">
                      <th className="py-2 pr-4 font-medium">{ti('inventory.desk.col.name')}</th>
                      <th className="px-3 py-2 text-right font-medium">
                        {ti('inventory.desk.col.stock')}
                      </th>
                      {columns.map((category) => (
                        <th
                          key={category.id}
                          className={`px-3 py-2 text-right font-medium ${
                            category.id === shown ? 'bg-info-bg font-semibold text-primary' : ''
                          }`}
                        >
                          {category.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((product) => (
                      <PriceRow
                        key={product.key}
                        product={product}
                        marked={shown}
                        columns={columns.map(({ id }) => id)}
                      />
                    ))}
                  </tbody>
                </table>
                {check.hasMore ? (
                  <div className="flex justify-center py-4">
                    <Button
                      label={ti('inventory.priceCheck.more')}
                      onClick={() => setPaging({ key: searchText, pages: pages + 1 })}
                      data-testid={`${testId}.more`}
                    />
                  </div>
                ) : null}
              </>
            )
          }
        </QueryPanel>
      </div>
    </div>
  );
}

/** One product: name and fit, its stock or each colour's, then a price per category. */
function PriceRow({
  product,
  marked,
  columns,
}: {
  readonly product: CheckedProduct;
  readonly marked: string | null;
  /** The categories with a column. */
  readonly columns: readonly string[];
}): React.JSX.Element {
  const row = `${testId}.row.${product.key}`;
  return (
    <tr className="border-b border-border align-top" data-testid={row}>
      <td className="py-2 pr-4">
        <div className="break-words text-body font-semibold text-text">{product.name}</div>
        {product.fits === null && product.code === null ? null : (
          <div className="break-words text-small text-text-muted">
            {[product.code, product.fits].filter((s) => s !== null && s !== '').join(' · ')}
          </div>
        )}
        {product.consigned ? <ConsignedMark testId={`${row}.consigned`} /> : null}
      </td>
      <td className="px-3 py-2 text-right">
        {product.onHand === null ? (
          <span className="text-body text-text-muted" data-testid={`${row}.stock`}>
            {ti('inventory.category.service')}
          </span>
        ) : product.options === null ? (
          <span
            className={`tabular text-body ${product.onHand < 0 ? 'font-semibold text-danger' : product.onHand === 0 ? 'text-text-muted' : 'text-text'}`}
            data-testid={`${row}.stock`}
          >
            {stockText(product.onHand)}
          </span>
        ) : (
          <ul className="flex flex-wrap justify-end gap-1" data-testid={`${row}.options`}>
            {product.options.map((option) => (
              <li
                key={option.id}
                className="flex items-center gap-1 rounded-xs border border-border px-1.5 py-0.5 text-small"
              >
                <span className={option.onHand > 0 ? 'text-text' : 'text-text-muted'}>
                  {option.label}
                </span>
                <span
                  className={`tabular ${option.onHand < 0 ? 'font-semibold text-danger' : option.onHand === 0 ? 'text-text-muted' : 'font-semibold text-text'}`}
                >
                  {stockText(option.onHand)}
                </span>
                {option.ownPrice === null ? null : (
                  <span className="tabular text-text-muted">{formatMoney(option.ownPrice)}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </td>
      {(product.prices ?? [])
        .filter((price) => columns.includes(price.categoryId))
        .map((price) => {
          const on = price.categoryId === marked;
          return (
            <td
              key={price.categoryId}
              className={`tabular px-3 py-2 text-right text-body ${on ? 'bg-info-bg font-semibold text-text' : 'text-text'}`}
              data-testid={on ? `${row}.price.marked` : undefined}
            >
              {price.price === null ? (
                <span className="text-small font-normal text-text-muted">
                  {ti('inventory.priceCheck.noPrice')}
                </span>
              ) : (
                formatMoney(price.price)
              )}
            </td>
          );
        })}
    </tr>
  );
}
