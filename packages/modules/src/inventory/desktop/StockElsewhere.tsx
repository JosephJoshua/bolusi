// "Stok di toko lain" beside a part on the counter PC: how many every other store holds now, read
// live, each with "Minta" for whoever may ask a store for parts (elsewhere-view.tsx).
import { Button, Section } from '@bolusi/ui-web';

import { useStockElsewhere, type StockAsk } from '../elsewhere-view.js';
import { ti } from '../i18n.js';

const testId = 'inventory.desk.part.elsewhere';

export function StockElsewhereSection({
  part,
  onAsk,
}: {
  readonly part: {
    readonly id: string;
    readonly name: string;
    readonly onHand: number;
    /** A Jasa keeps no stock: nothing to list or ask for. */
    readonly service: boolean;
  };
  /** Opens Minta barang filled for that store; absent where this page cannot open it. */
  readonly onAsk?: ((ask: StockAsk) => void) | undefined;
}): React.JSX.Element | null {
  const elsewhere = useStockElsewhere(part);
  if (!elsewhere.shown) return null;
  const { state } = elsewhere;
  const failed = state.kind === 'offline' || state.kind === 'unavailable';
  return (
    <Section
      title={ti('inventory.elsewhere.title')}
      action={
        failed ? (
          <Button
            label={ti('inventory.elsewhere.retry')}
            variant="text"
            size="sm"
            className="-my-1"
            onClick={elsewhere.retry}
            data-testid={`${testId}.retry`}
          />
        ) : undefined
      }
      testId={testId}
    >
      {elsewhere.empty !== null ? (
        <p className="text-small text-text-muted" data-testid={`${testId}.empty`}>
          {elsewhere.empty}
        </p>
      ) : null}
      {state.kind === 'listed' && state.stores.length > 0 ? (
        <ul>
          {state.stores.map((store, index) => (
            <li
              key={store.storeId}
              className={`flex items-center gap-4 py-2 ${index === 0 ? '' : 'border-t border-border'}`}
              data-testid={`${testId}.store.${store.storeId}`}
            >
              <span className="min-w-0 flex-1 text-body font-semibold text-text">
                {elsewhere.label(store)}
              </span>
              <span className="tabular shrink-0 text-body font-semibold text-text">
                {elsewhere.value(store)}
              </span>
              {elsewhere.asks && onAsk !== undefined ? (
                <Button
                  label={ti('inventory.elsewhere.ask')}
                  variant="text"
                  size="sm"
                  className="-my-1 shrink-0"
                  onClick={() => onAsk(elsewhere.askOf(store))}
                  data-testid={`${testId}.ask.${store.storeId}`}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}
