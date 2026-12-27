// Parts taken out of a dead phone the shop may keep, on the counter PC: what came out of it, with
// the dialog that takes one into stock.
import { Button, Section } from '@bolusi/ui-web';
import { useState } from 'react';

import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { usePartsFromPhone, useTakeFromPhone } from '../from-phone.js';
import { ti } from '../i18n.js';
import type { DonorPhone } from '../queries.js';
import { discardCopy } from './dialogs.js';
import { PartOption } from './UsedParts.js';

interface Device {
  readonly brand: string;
  readonly model: string;
}

export function PartsFromPhoneSection({
  phone,
  device,
  onDone,
  testId = 'inventory.desk.fromPhone',
}: {
  readonly phone: DonorPhone;
  readonly device: Device;
  readonly onDone: (said: string) => void;
  readonly testId?: string | undefined;
}): React.JSX.Element | null {
  const [taking, setTaking] = useState(false);
  const { query, parts, takeable, hidden, retry } = usePartsFromPhone(phone);
  if (hidden) return null;
  return (
    <Section
      title={ti('inventory.fromPhone.title')}
      action={
        takeable ? (
          <Button
            label={ti('inventory.fromPhone.take')}
            aria-label={ti('inventory.fromPhone.takeTitle')}
            variant="text"
            size="sm"
            className="-my-1"
            onClick={() => setTaking(true)}
            data-testid={`${testId}.take`}
          />
        ) : undefined
      }
      testId={testId}
    >
      <QueryPanel query={query} onRetry={retry}>
        {() =>
          parts.length === 0 ? (
            <p className="text-body text-text-muted">{ti('inventory.fromPhone.none')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {parts.map((part) => (
                <li
                  key={part.itemId}
                  className="py-2 text-body text-text"
                  data-testid={`${testId}.part.${part.itemId}`}
                >
                  {part.name}
                </li>
              ))}
            </ul>
          )
        }
      </QueryPanel>
      {taking ? (
        <TakeFromPhoneDialog
          phone={phone}
          device={device}
          onClose={() => setTaking(false)}
          onDone={() => {
            setTaking(false);
            onDone(ti('inventory.fromPhone.done'));
          }}
        />
      ) : null}
    </Section>
  );
}

function TakeFromPhoneDialog({
  phone,
  device,
  onClose,
  onDone,
}: {
  readonly phone: DonorPhone;
  readonly device: Device;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { query, retry, none, picked, pick, take, runner } = useTakeFromPhone(
    phone,
    device,
    onDone,
  );
  const testId = 'inventory.desk.takeFromPhone';
  return (
    <TaskDialog
      title={ti('inventory.fromPhone.takeTitle')}
      description={none === null ? ti('inventory.fromPhone.hint') : undefined}
      runner={runner}
      dirty={picked !== null}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.fromPhone.takeAction')}
      onSubmit={take}
      submitDisabled={picked === null}
      hint={picked === null && none === null ? ti('inventory.use.pickFirst') : null}
      size="md"
      testId={testId}
    >
      <QueryPanel query={query} onRetry={retry}>
        {(rows) =>
          none !== null ? (
            <p className="text-body text-text">{none}</p>
          ) : (
            <ul role="radiogroup" aria-label={ti('inventory.fromPhone.takeTitle')}>
              {rows.map((row) => (
                <PartOption
                  key={row.id}
                  row={row}
                  note={null}
                  selected={picked?.id === row.id}
                  onPick={() => pick(row)}
                  testId={`${testId}.choice.${row.id}`}
                />
              ))}
            </ul>
          )
        }
      </QueryPanel>
    </TaskDialog>
  );
}
