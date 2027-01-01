// "Catatan tertahan" on the counter PC: a row of Perlu dicek opens one person's changes from one
// device in this dialog, with the one question and its two answers; "Tolak" asks again, as it
// cannot be taken back. What an answer could not do is said over the list.
import { t } from '@bolusi/i18n';
import type { HeldWorkGroup } from '@bolusi/schemas';
import { Banner, Button, ConfirmDialog, Dialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { heldMade, heldSections, type HeldWork } from '../held-work.js';
import { tn } from '../i18n.js';
import { useDoneNote } from '../../screen-kit/index.js';

export function HeldWorkPanel({
  held,
  open,
  onOpen: setOpen,
  readAt,
  testId,
}: {
  readonly held: HeldWork;
  /** The changes being read; null when none are. */
  readonly open: HeldWorkGroup | null;
  readonly onOpen: (group: HeldWorkGroup | null) => void;
  readonly readAt: number;
  readonly testId: string;
}): React.JSX.Element {
  const done = useDoneNote();
  const [declining, setDeclining] = useState<HeldWorkGroup | null>(null);
  const id = `${testId}.heldWork`;
  return (
    <section className="px-6 pb-3 empty:hidden" data-testid={id}>
      {held.failed ? (
        <Banner
          tone="warning"
          message={tn('repair.attention.heldWork.failed')}
          onDismiss={held.clear}
          dismissLabel={t('core.action.close')}
        />
      ) : held.stillRefused > 0 ? (
        <Banner
          tone="danger"
          message={tn('repair.attention.heldWork.stillRefused', { count: held.stillRefused })}
          onDismiss={held.clear}
          dismissLabel={t('core.action.close')}
        />
      ) : null}
      <Dialog
        open={open !== null}
        onRequestClose={() => setOpen(null)}
        title={tn('repair.attention.heldWork.openTitle', { name: open?.userName ?? '' })}
        description={open === null ? undefined : heldMade(open, readAt)}
        closeLabel={t('core.action.close')}
        note={{ text: tn('repair.attention.heldWork.ask'), tone: 'question' }}
        footer={
          open === null ? null : (
            <>
              <Button
                label={tn('repair.attention.heldWork.decline')}
                variant="secondary"
                disabled={held.busy}
                onClick={() => {
                  setDeclining(open);
                  setOpen(null);
                }}
                data-testid={`${id}.decline`}
              />
              <Button
                label={tn('repair.attention.heldWork.accept')}
                variant="primary"
                disabled={held.busy}
                onClick={() => {
                  const group = open;
                  setOpen(null);
                  void held.decide(group, 'accept', done.say);
                }}
                data-testid={`${id}.accept`}
              />
            </>
          )
        }
        testId={`${id}.open`}
      >
        {open === null ? null : (
          <div className="flex flex-col gap-5" data-testid={`${id}.open.changes`}>
            {heldSections(open, readAt).map((section) => (
              <section key={section.subject ?? ''} className="flex flex-col gap-2">
                {section.heading === null ? null : (
                  <h3 className="text-body font-semibold text-text">{section.heading}</h3>
                )}
                <ul className="flex flex-col gap-2">
                  {section.rows.map((row) => (
                    <li key={row.id} className="flex items-baseline gap-4">
                      <span className="min-w-0 flex-1 text-body text-text">
                        {row.what}
                        {row.part === null ? null : (
                          <span className="text-text-muted"> · {row.part}</span>
                        )}
                      </span>
                      <span className="tabular shrink-0 text-small text-text-muted">
                        {row.when}
                      </span>
                      <span className="tabular w-28 shrink-0 text-right text-body font-semibold text-text">
                        {row.amount}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={declining !== null}
        title={tn('repair.attention.heldWork.declineAsk', { name: declining?.userName ?? '' })}
        message={tn('repair.attention.heldWork.declineBody')}
        confirmLabel={tn('repair.attention.heldWork.decline')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          const group = declining;
          setDeclining(null);
          if (group !== null) void held.decide(group, 'decline', done.say);
        }}
        onCancel={() => setDeclining(null)}
        testId={`${id}.declineAsk`}
      />
    </section>
  );
}
