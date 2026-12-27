// "Barang datang" on the PC, from Mulai: what suppliers and other stores have on the way here. A
// click counts that delivery in, in the dialog its own place uses.
import { t } from '@bolusi/i18n';
import { Button, Chip, PageHeader, Section, StatePanel } from '@bolusi/ui-web';
import { ChevronRight, PackageOpen } from 'lucide-react';
import { useState } from 'react';

import { ReceiveTransferDialog } from '../../inventory/desktop/transfer-dialogs.js';
import { ti } from '../../inventory/i18n.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { useArrivals, type ArrivalLine, type Arriving } from '../arrivals.js';
import { buysParts } from '../constants.js';
import { tp } from '../i18n.js';
import { usePurchasingRuntime } from '../runtime.js';
import { ReceiveDialog } from './dialogs.js';

const TEST_ID = 'purchasing.desk.arrivals';

export interface ArrivalsPageProps {
  readonly onBack: () => void;
  /** Writes the order goods came without, for whoever buys. */
  readonly onNewOrder: () => void;
}

export function ArrivalsPage({ onBack, onNewOrder }: ArrivalsPageProps): React.JSX.Element {
  const [now] = useState(() => Date.now());
  const [receiving, setReceiving] = useState<Arriving | null>(null);
  const { note, say } = useDoneNote();
  const { query, runner, openOrder, openTransfer } = useArrivals(now, (arriving) => {
    say(null);
    setReceiving(arriving);
  });
  const buys = buysParts(usePurchasingRuntime());
  const close = (): void => setReceiving(null);
  const done = (said: string): void => {
    close();
    say(said);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader
        title={tp('purchasing.arrivals.title')}
        onBack={onBack}
        backLabel={t('core.action.back')}
        actions={
          buys ? (
            <Button
              label={tp('purchasing.arrivals.newOrder')}
              variant="secondary"
              onClick={onNewOrder}
              data-testid={`${TEST_ID}.newOrder`}
            />
          ) : undefined
        }
      />
      <div className="min-h-0 flex-1 scroll-pane-6 pb-6 pt-2">
        <div className="flex max-w-4xl flex-col gap-8">
          <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
          {note === null ? null : <p className="text-body text-text-muted">{note}</p>}
          <QueryPanel query={query} onRetry={() => undefined}>
            {({ orders, transfers }) => (
              <>
                {orders.length + transfers.length === 0 ? (
                  <StatePanel
                    icon={PackageOpen}
                    title={tp('purchasing.arrivals.empty')}
                    testId={`${TEST_ID}.empty`}
                  />
                ) : null}
                {orders.length === 0 ? null : (
                  <Section
                    title={tp('purchasing.arrivals.fromSupplier')}
                    testId={`${TEST_ID}.orders`}
                  >
                    <Lines lines={orders} onOpen={openOrder} />
                  </Section>
                )}
                {transfers.length === 0 ? null : (
                  <Section
                    title={tp('purchasing.arrivals.fromStore')}
                    testId={`${TEST_ID}.transfers`}
                  >
                    <Lines lines={transfers} onOpen={openTransfer} />
                  </Section>
                )}
                {buys ? null : (
                  <p className="text-body text-text-muted">{tp('purchasing.arrivals.askOrder')}</p>
                )}
              </>
            )}
          </QueryPanel>
        </div>
      </div>
      {receiving?.kind === 'order' ? (
        <ReceiveDialog
          order={receiving.order}
          onClose={close}
          onDone={() => done(tp('purchasing.done.received'))}
        />
      ) : receiving?.kind === 'transfer' ? (
        <ReceiveTransferDialog
          transfer={receiving.transfer}
          onClose={close}
          onDone={(said) => done(ti(said))}
        />
      ) : null}
    </div>
  );
}

/** Deliveries as rows whose columns line up: whose, how much, where it stands. */
function Lines({
  lines,
  onOpen,
}: {
  readonly lines: readonly ArrivalLine[];
  readonly onOpen: (id: string) => void;
}): React.JSX.Element {
  return (
    <ul className="-mx-2 flex flex-col divide-y divide-border">
      {lines.map((line) => (
        <li key={line.key}>
          <button
            type="button"
            onClick={() => onOpen(line.key)}
            className="grid min-h-14 w-full cursor-pointer grid-cols-[minmax(0,1fr)_6rem_11rem_1rem] items-center gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
            data-testid={`${TEST_ID}.row.${line.key}`}
          >
            <span className="min-w-0">
              <span className="block break-words text-body font-semibold text-text">
                {line.from}
              </span>
              <span className="block text-small text-text-muted">{line.meta}</span>
            </span>
            <span className="tabular text-right text-body text-text">{line.details}</span>
            <span className="flex">
              {line.chip === null ? null : (
                <Chip
                  label={line.chip.label}
                  icon={CHIP_ICON[line.chip.icon]}
                  tone={line.chip.tone}
                />
              )}
            </span>
            <ChevronRight aria-hidden size={16} className="text-text-muted" />
          </button>
        </li>
      ))}
    </ul>
  );
}
