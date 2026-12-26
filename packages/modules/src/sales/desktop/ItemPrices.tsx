// "Harga jual" on a Barang item on the counter PC: what each price category pays in this store, and
// the two forms that change them (`usePriceForm`, as on the phone). The main owner changes the
// business's list; a store owner sets what this store charges apart from it.
import { formatMoney } from '@bolusi/i18n';
import { Button, Section } from '@bolusi/ui-web';
import { useState } from 'react';

import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';

import { costWarning } from '../cost-warning.js';
import { tsales } from '../i18n.js';
import {
  fieldNote,
  MAX_TYPED_PRICE,
  PRICE_EDIT_LABEL,
  PRICE_EDIT_TITLE,
  ofOption,
  priceEdits,
  priceNote,
  productPricesNote,
  useItemPrices,
  usePriceForm,
  type PriceLine,
  type PriceEdit,
} from '../item-prices.js';
import { useSalesRuntime } from '../runtime.js';

const testId = 'sales.desk.prices';

export function ItemPricesSection({
  itemId,
  productId = null,
  optionName = null,
  cost,
}: {
  readonly itemId: string;
  /** The product the item is an option of: its prices are the product's, changed for all options. */
  readonly productId?: string | null | undefined;
  /** The option's value (Hitam), named in the form for its own price. */
  readonly optionName?: string | null | undefined;
  /** The item's average cost for people who may see it, else null: prices under it are flagged. */
  readonly cost: number | null;
}): React.JSX.Element {
  const runtime = useSalesRuntime();
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<PriceEdit | null>(null);
  const { note: notice, say: setNotice } = useDoneNote();
  const prices = useItemPrices(itemId, retry);

  return (
    <Section title={tsales('sales.prices.title')} testId={testId}>
      <QueryPanel query={prices} onRetry={() => setRetry((n) => n + 1)}>
        {(rows) => {
          const editors = priceEdits(runtime, productId !== null, rows);
          return (
            <>
              {notice === null ? null : (
                <p
                  className="mb-2 text-small font-semibold text-success"
                  role="status"
                  data-testid={`${testId}.saved`}
                >
                  {notice}
                </p>
              )}
              {productId === null ? null : (
                <p className="mb-1 text-small text-text-muted" data-testid={`${testId}.forProduct`}>
                  {productPricesNote(rows)}
                </p>
              )}
              <ul>
                {rows.map((line, index) => (
                  <PriceRow key={line.categoryId} line={line} cost={cost} first={index === 0} />
                ))}
              </ul>
              {editors.length === 0 ? null : (
                // Below the rows, as on the phone: beside the title they overflow a narrow pane.
                <div
                  className={`-ml-2 mt-2 flex gap-x-2 ${editors.length > 2 ? 'flex-col items-start' : 'flex-wrap'}`}
                >
                  {editors.map((list) => (
                    <Button
                      key={list}
                      label={tsales(PRICE_EDIT_LABEL[list])}
                      variant="text"
                      size="sm"
                      onClick={() => {
                        setNotice(null);
                        setEditing(list);
                      }}
                      data-testid={`${testId}.edit.${list}`}
                    />
                  ))}
                </div>
              )}
              {editing === null ? null : (
                <PriceDialog
                  // An option's own price is the option's; the rest are its product's, for all.
                  itemId={ofOption(editing) ? itemId : (productId ?? itemId)}
                  forProduct={!ofOption(editing) && productId !== null}
                  optionName={optionName}
                  list={editing}
                  cost={cost}
                  onClose={() => setEditing(null)}
                  onDone={(saved) => {
                    setEditing(null);
                    setNotice(saved);
                  }}
                />
              )}
            </>
          );
        }}
      </QueryPanel>
    </Section>
  );
}

function PriceRow({
  line,
  cost,
  first,
}: {
  readonly line: PriceLine;
  readonly cost: number | null;
  readonly first: boolean;
}): React.JSX.Element {
  const note = priceNote(line);
  const warning = costWarning(line.price, cost);
  return (
    <li
      className={`flex items-start gap-4 py-2 ${first ? '' : 'border-t border-border'}`}
      data-testid={`${testId}.${line.categoryId}`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-body font-semibold text-text">{line.name}</div>
        {note === null ? null : <div className="text-small text-text-muted">{note}</div>}
        {warning === null ? null : (
          <div
            className="text-small text-warning"
            data-testid={`${testId}.${line.categoryId}.belowCost`}
          >
            {warning}
          </div>
        )}
      </div>
      <span
        className={
          line.price === null
            ? 'shrink-0 text-right text-body text-text-muted'
            : 'tabular shrink-0 text-right text-body font-semibold text-text'
        }
        data-testid={`${testId}.${line.categoryId}.price`}
      >
        {line.price === null ? tsales('sales.prices.notSet') : formatMoney(line.price)}
      </span>
    </li>
  );
}

/** Name and price field, under one header row. */
const ROW = 'grid grid-cols-[minmax(0,1fr)_200px] items-start gap-3';

export interface PriceDialogProps {
  /** The item, or the product, whose prices the form changes. */
  readonly itemId: string;
  readonly forProduct: boolean;
  readonly optionName: string | null;
  readonly list: PriceEdit;
  readonly cost: number | null;
  readonly onClose: () => void;
  readonly onDone: (notice: string | null) => void;
  /** Opened away from the item (from Jual): its name, said first. */
  readonly itemName?: string | undefined;
}

/** The form over the prices of what it changes, read afresh: a product's are not its option's. */
export function PriceDialog(props: PriceDialogProps): React.JSX.Element | null {
  const prices = useItemPrices(props.itemId);
  if (prices.status !== 'ready') return null;
  return <PriceForm {...props} lines={prices.data} />;
}

function PriceForm({
  itemId,
  forProduct,
  optionName,
  list,
  lines,
  cost,
  onClose,
  onDone,
  itemName,
}: PriceDialogProps & { readonly lines: readonly PriceLine[] }): React.JSX.Element {
  const form = usePriceForm(itemId, list, lines, cost);
  const dialogId = `${testId}.form`;
  return (
    <TaskDialog
      title={tsales(PRICE_EDIT_TITLE[list].title)}
      description={[
        itemName === undefined ? '' : `${itemName}.`,
        // An option's form names it; each empty field says what it falls back to.
        // The title says which stores a price is for.
        !ofOption(list)
          ? ''
          : optionName !== null
            ? tsales(
                list === 'option' ? 'sales.prices.optionOnly' : 'sales.prices.storeOptionOnly',
                {
                  option: optionName,
                },
              )
            : tsales(PRICE_EDIT_TITLE[list].lead),
        forProduct ? tsales('sales.prices.forProduct') : '',
      ]
        .filter((text) => text !== '')
        .join(' ')}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tsales('sales.discard.title'),
        message: tsales('sales.prices.discard'),
        confirm: tsales('sales.discard.confirm'),
        keep: tsales('sales.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tsales('sales.prices.save')}
      onSubmit={() => form.save(onDone)}
      testId={dialogId}
    >
      <div className="flex flex-col gap-3">
        <div className={`${ROW} text-small font-semibold text-text`} aria-hidden>
          <span>{tsales('sales.prices.category')}</span>
          <span className="text-right">{tsales('sales.prices.price')}</span>
        </div>
        {form.rows.map((row) => (
          <div key={row.categoryId} className={ROW}>
            <span className="pt-2 text-body text-text">{row.name}</span>
            <div className="flex flex-col gap-1">
              <MoneyField
                label={row.name}
                labelHidden
                prefix={tsales('sales.amount.currency')}
                max={MAX_TYPED_PRICE}
                value={row.digits === '' ? null : Number(row.digits)}
                hint={fieldNote(row) ?? undefined}
                error={row.problem ?? undefined}
                onChange={(value) => form.set(row.categoryId, value === null ? '' : String(value))}
                data-testid={`${dialogId}.${row.categoryId}`}
              />
              {row.belowCost === null ? null : (
                <p
                  className="text-small text-warning"
                  data-testid={`${dialogId}.${row.categoryId}.belowCost`}
                >
                  {row.belowCost}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </TaskDialog>
  );
}
