// "Buat pesanan dari Perlu dipesan" on the counter PC: the parts to get in, grouped by where each
// comes from; one order draft per supplier and one request per store on save. It reads and does
// what the phone's step does (restock-form).
import { Button, Section } from '@bolusi/ui-web';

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
  useMakeRestockDrafts,
  useRestockPlan,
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
  const { query, swap } = useRestockPlan(0);
  const { runner, make } = useMakeRestockDrafts(onDone);
  const oftenFaulty = useOftenFaulty();
  const plan = query.status === 'ready' ? query.data : null;
  const count = (plan?.groups.length ?? 0) + (plan?.asks.length ?? 0);
  const spendWarning = useOrderSpendWarning(plan?.groups ?? []);
  const testId = 'purchasing.desk.restock';
  return (
    <TaskDialog
      title={tp('purchasing.restock.title')}
      description={tp('purchasing.restock.leadShort')}
      runner={runner}
      dirty={false}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={restockSaveLabel(plan)}
      onSubmit={() => plan !== null && make(plan)}
      submitDisabled={count === 0}
      hint={
        plan === null
          ? null
          : count === 0
            ? tp('purchasing.restock.none')
            : plan.groups.length > 0
              ? tp('purchasing.restock.footer')
              : null
      }
      size="md"
      testId={testId}
    >
      <QueryPanel query={query} onRetry={() => undefined}>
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
                  onSwap={swap}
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
                <Lines onSwap={swap} lines={ask.lines} testId={`${testId}.ask.${ask.storeId}`} />
              </Section>
            ))}
            {data.unknown.length === 0 ? null : (
              <Section title={tp('purchasing.restock.unknown')} testId={`${testId}.unknown`}>
                <p className="text-small text-text-muted">{tp('purchasing.restock.unknownHint')}</p>
                <Lines
                  onSwap={swap}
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
  onSwap,
  testId,
}: {
  readonly lines: readonly RestockLine[];
  /** What to say of a part that keeps failing; absent where it is asked from another store. */
  readonly noteOf?: ((itemId: string) => string | null) | undefined;
  readonly onSwap: (itemId: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul>
      {lines.map((line) => (
        <li
          key={line.itemId}
          className="flex items-baseline gap-4 border-b border-border py-2 last:border-b-0"
          data-testid={`${testId}.line.${line.itemId}`}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-body text-text">{line.name}</span>
            <span className="tabular text-small text-text-muted">{restockCaption(line)}</span>
            <FaultyNote
              note={noteOf?.(line.itemId) ?? null}
              testId={`${testId}.line.${line.itemId}.faulty`}
            />
            {line.note === undefined ? null : (
              <span className="text-small text-text-muted">{line.note}</span>
            )}
            {line.swap === undefined ? null : (
              <Button
                variant="text"
                size="sm"
                label={line.swap}
                onClick={() => onSwap(line.itemId)}
                className="-ml-2 self-start"
                data-testid={`${testId}.line.${line.itemId}.swap`}
              />
            )}
          </span>
          <span className="tabular text-body font-semibold text-text">
            {tp('purchasing.restock.line', { count: line.qty })}
          </span>
        </li>
      ))}
    </ul>
  );
}
