// "Pilihan" beside an item on the counter PC: every option of its product (each colour of a
// softcase) with this store's stock, the open one marked, the others a click away; owners add more.
import { Button, Section } from '@bolusi/ui-web';
import { ChevronRight, Plus } from 'lucide-react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import { stockText } from '../labels.js';
import { optionLabel, useProductOptions } from '../product-options.js';
import type { ItemDetailRow } from '../queries.js';

const testId = 'inventory.desk.part.options';

export function ProductOptionsSection({
  part,
  onOpen,
  onAdd,
}: {
  readonly part: ItemDetailRow;
  readonly onOpen: (itemId: string) => void;
  readonly onAdd: () => void;
}): React.JSX.Element | null {
  const options = useProductOptions(part);
  if (options === null) return null;
  return (
    <Section
      title={ti('inventory.detail.options')}
      action={
        options.canAdd ? (
          <Button
            label={ti('inventory.detail.addOption')}
            icon={Plus}
            variant="text"
            size="sm"
            className="-my-1"
            onClick={onAdd}
            data-testid={`${testId}.add`}
          />
        ) : undefined
      }
      testId={testId}
    >
      <QueryPanel query={options.query} onRetry={() => undefined}>
        {(rows) => (
          <ul className="divide-y divide-border rounded-sm border border-border">
            {rows.map((option) => {
              const self = option.id === part.id;
              const stock = (
                <span
                  className={`tabular shrink-0 text-body font-semibold ${option.onHand < 0 ? 'text-danger' : 'text-text'}`}
                  data-testid={`${testId}.${option.id}.stock`}
                >
                  {stockText(option.onHand)}
                </span>
              );
              const label = optionLabel(option, options.field);
              return (
                <li key={option.id} data-testid={`${testId}.${option.id}`}>
                  {self ? (
                    <div
                      className="flex items-center gap-3 bg-surface-alt px-3 py-2"
                      aria-current="true"
                    >
                      <span className="min-w-0 flex-1 text-body font-semibold text-text">
                        {label}
                        <span className="ml-2 text-small font-normal text-text-muted">
                          {ti('inventory.detail.thisOption')}
                        </span>
                      </span>
                      {stock}
                      <span className="w-4 shrink-0" />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpen(option.id)}
                      className="flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left hover:bg-surface-alt"
                      data-testid={`${testId}.${option.id}.open`}
                    >
                      <span className="min-w-0 flex-1 text-body text-text">{label}</span>
                      {stock}
                      <ChevronRight className="h-4 w-4 shrink-0 text-text-muted" aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </QueryPanel>
    </Section>
  );
}
