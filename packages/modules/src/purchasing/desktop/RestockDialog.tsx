// "Buat pesanan dari Perlu dipesan" on the counter PC: the parts to get in, grouped by where each
// comes from; one order draft per supplier and one request per store on save. It reads and does
// what the phone's step does (restock-form).
import { Button, IconButton, Section } from '@bolusi/ui-web';
import { X } from 'lucide-react';
import { useState } from 'react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';

import { SpendWarningNote } from '../../money/desktop/SpendWarningNote.js';
import { useOrderSpendWarning } from '../order-spend.js';
import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { tp } from '../i18n.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { useOftenFaulty } from '../often-faulty.js';
import { FaultyNote } from './FaultyNote.js';
import {
  restockCaption,
  restockGroupCaption,
  restockSaveLabel,
  useRestock,
  lineWithoutSource,
  noneText,
  type RestockForm,
  type RestockLine,
} from '../restock-form.js';

export function RestockDialog({
  onClose,
  onDone,
}: {
  readonly onClose: () => void;
  /** Gets what to say about the drafts saved. */
  readonly onDone: (done: string) => void;
}): React.JSX.Element {
  const form = useRestock(onDone);
  const { query, work, runner } = form;
  const oftenFaulty = useOftenFaulty();
  const count = (work?.groups.length ?? 0) + (work?.asks.length ?? 0);
  const spendWarning = useOrderSpendWarning(work?.groups ?? []);
  const testId = 'purchasing.desk.restock';
  return (
    <TaskDialog
      title={tp('purchasing.restock.title')}
      description={tp('purchasing.restock.leadShort')}
      runner={runner}
      dirty={form.dirty}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={restockSaveLabel(work)}
      onSubmit={form.save}
      submitDisabled={count === 0}
      hint={
        work === null
          ? null
          : count === 0
            ? noneText(query)
            : work.groups.length > 0
              ? tp('purchasing.restock.footer')
              : null
      }
      size="md"
      testId={testId}
    >
      <QueryPanel query={query} onRetry={form.retry}>
        {(data) => (
          <div className="flex flex-col gap-6">
            {spendWarning === null ? null : (
              <SpendWarningNote warning={spendWarning} testId={`${testId}.spend`} />
            )}
            {data.groups.map((group) => (
              <Section
                key={group.supplierId}
                title={group.supplierName}
                testId={`${testId}.group.${group.supplierId}`}
                action={
                  restockGroupCaption(group) === null ? undefined : (
                    <span
                      className="text-small text-text-muted"
                      data-testid={`${testId}.group.${group.supplierId}.draft`}
                    >
                      {restockGroupCaption(group)}
                    </span>
                  )
                }
              >
                <FaultyNote
                  note={oftenFaulty.supplier(group.supplierId)}
                  testId={`${testId}.group.${group.supplierId}.faulty`}
                />
                <Lines
                  form={form}
                  lines={group.lines}
                  noteOf={oftenFaulty.item}
                  testId={`${testId}.group.${group.supplierId}`}
                />
              </Section>
            ))}
            {data.asks.map((ask) => (
              <Section
                key={ask.storeId}
                title={ask.storeName}
                testId={`${testId}.ask.${ask.storeId}`}
              >
                <p className="text-small text-text-muted">{tp('purchasing.restock.askHint')}</p>
                <Lines form={form} lines={ask.lines} testId={`${testId}.ask.${ask.storeId}`} />
              </Section>
            ))}
            {data.unknown.length === 0 ? null : (
              <Section title={tp('purchasing.restock.unknown')} testId={`${testId}.unknown`}>
                <p className="text-small text-text-muted">{tp('purchasing.restock.unknownHint')}</p>
                <Lines
                  form={form}
                  lines={data.unknown}
                  noteOf={oftenFaulty.item}
                  testId={`${testId}.unknown`}
                />
              </Section>
            )}
          </div>
        )}
      </QueryPanel>
    </TaskDialog>
  );
}

function Lines({
  lines,
  noteOf,
  form,
  testId,
}: {
  readonly lines: readonly RestockLine[];
  /** What to say of a part that keeps failing; absent where it is asked from another store. */
  readonly noteOf?: ((itemId: string) => string | null) | undefined;
  readonly form: RestockForm;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul>
      {lines.map((line) => (
        <Line
          key={line.key}
          line={line}
          faulty={noteOf?.(line.itemId) ?? null}
          form={form}
          testId={`${testId}.line.${line.itemId}`}
        />
      ))}
    </ul>
  );
}

/** The supplier list opens under its line, which can be the dialog's last: brought in view, to type. */
function reveal(node: HTMLDivElement | null): void {
  node?.scrollIntoView({ block: 'nearest' });
  node?.querySelector('input')?.focus({ preventScroll: true });
}

function Line({
  line,
  faulty,
  form,
  testId,
}: {
  readonly line: RestockLine;
  readonly faulty: string | null;
  readonly form: RestockForm;
  readonly testId: string;
}): React.JSX.Element {
  const [picking, setPicking] = useState(false);
  const noSource = lineWithoutSource(line);
  return (
    <li
      className="flex flex-col gap-2 border-b border-border py-3 last:border-b-0"
      data-testid={testId}
    >
      <div className="flex items-center gap-4">
        <span className={`min-w-0 flex-1 text-body ${line.left ? 'text-text-muted' : 'text-text'}`}>
          {line.name}
        </span>
        {line.left ? (
          <Button
            variant="text"
            size="sm"
            label={tp('purchasing.restock.takeBack')}
            aria-label={`${tp('purchasing.restock.takeBack')} ${line.name}`}
            onClick={() => form.leave(line.key)}
            data-testid={`${testId}.back`}
          />
        ) : noSource ? (
          <span className="tabular text-body font-semibold text-text">
            {tp('purchasing.restock.line', { count: line.qty })}
          </span>
        ) : (
          <div className="flex items-center gap-2">
            <QtyField
              label={`${tp('purchasing.form.qty')} ${line.name}`}
              labelHidden
              value={line.qty}
              onChange={(qty) => form.setCount(line.key, qty)}
              min={1}
              max={line.max}
              testId={`${testId}.qty`}
            />
            <IconButton
              icon={X}
              label={`${tp('purchasing.restock.leave')} ${line.name}`}
              onClick={() => form.leave(line.key)}
              data-testid={`${testId}.leave`}
            />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="tabular text-small text-text-muted">
          {line.left ? tp('purchasing.restock.left') : restockCaption(line)}
        </span>
        {line.left ? null : (
          <>
            <FaultyNote note={faulty} testId={`${testId}.faulty`} />
            {line.note === undefined && line.swap === undefined ? null : (
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 flex-1 text-small text-text-muted">{line.note}</span>
                {line.swap === undefined ? null : (
                  <Button
                    variant="text"
                    size="sm"
                    label={line.swap}
                    onClick={() => form.swap(line.itemId)}
                    className="-mr-2 shrink-0"
                    data-testid={`${testId}.swap`}
                  />
                )}
              </div>
            )}
            {(noSource || line.chosen) && !picking ? (
              <Button
                variant="text"
                size="sm"
                label={tp(
                  noSource ? 'purchasing.supplier.pick' : 'purchasing.restock.changeSupplier',
                )}
                aria-label={`${tp('purchasing.supplier.pick')} ${line.name}`}
                onClick={() => setPicking(true)}
                className="-ml-2 self-start"
                data-testid={`${testId}.supplier`}
              />
            ) : null}
          </>
        )}
      </div>
      {picking ? (
        <div ref={reveal}>
          <PickList
            options={form.suppliers}
            value={null}
            onChange={(supplierId) => {
              setPicking(false);
              form.setSupplier(line.itemId, supplierId);
            }}
            label={tp('purchasing.form.supplier')}
            searchHint={tp('purchasing.supplier.searchHint')}
            testId={`${testId}.pick`}
          />
        </div>
      ) : null}
    </li>
  );
}
