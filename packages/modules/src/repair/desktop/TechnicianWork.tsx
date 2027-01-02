// "Per teknisi" on the PC: one line per technician, busiest first: their work in hand, what is late
// or waited on in the store, and the oldest, so technicians compare at a glance. "Lihat di daftar"
// narrows the board to that technician's servisan.
import { t } from '@bolusi/i18n';
import { Avatar, Button, Dialog } from '@bolusi/ui-web';

import { UserRound } from 'lucide-react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { tn } from '../i18n.js';
import { technicianWorkFacts } from '../labels.js';
import { useTechnicianWork } from '../queue-hooks.js';

export function TechnicianWorkDialog({
  now,
  onShowTechnician,
  onShowUnassigned,
  onClose,
}: {
  readonly now: number;
  /** Narrows the board to one technician's servisan. */
  readonly onShowTechnician: (userId: string) => void;
  /** Opens the board's list of servisan nobody holds yet. */
  readonly onShowUnassigned: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const work = useTechnicianWork(now, true);
  const testId = 'repair.desk.team';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.team.title')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={testId}
    >
      <QueryPanel query={work} onRetry={() => undefined}>
        {(data) =>
          data.technicians.length === 0 ? (
            <p className="text-body text-text-muted">{tn('repair.team.empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.technicians.map((person) => (
                <li
                  key={person.id}
                  className="py-3 first:pt-0 last:pb-0"
                  data-testid={`${testId}.person.${person.id}`}
                >
                  <div className="flex items-center gap-3">
                    <Avatar userId={person.id} name={person.name} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="text-body font-semibold text-text">{person.name}</p>
                      <p className="text-small text-text-muted">
                        {technicianWorkFacts(person, now)}
                      </p>
                    </div>
                    {person.open === 0 ? null : (
                      <Button
                        label={tn('repair.team.showList')}
                        variant="text"
                        edge="end"
                        onClick={() => {
                          onShowTechnician(person.id);
                          onClose();
                        }}
                        data-testid={`${testId}.person.${person.id}.list`}
                      />
                    )}
                  </div>
                </li>
              ))}
              {data.unassigned === 0 ? null : (
                <li
                  className="flex items-center gap-3 py-3 last:pb-0"
                  data-testid={`${testId}.unassigned`}
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-alt text-text-muted">
                    <UserRound size={20} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-body font-semibold text-text">
                      {tn('repair.team.unassigned')}
                    </p>
                    <p className="text-small text-text-muted">
                      {tn('repair.assign.load', { count: data.unassigned })}
                    </p>
                  </div>
                  <Button
                    label={tn('repair.team.showList')}
                    variant="text"
                    edge="end"
                    onClick={() => {
                      onShowUnassigned();
                      onClose();
                    }}
                    data-testid={`${testId}.unassigned.list`}
                  />
                </li>
              )}
            </ul>
          )
        }
      </QueryPanel>
    </Dialog>
  );
}
