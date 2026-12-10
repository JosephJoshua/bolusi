// "Catatan karyawan nonaktif" on the counter PC: above Perlu dicek's table, one row per person and
// device whose changes wait for the owner. A row opens its changes in a dialog with the one
// question and its two answers; "Tolak" asks again, as it cannot be taken back.
import { t } from '@bolusi/i18n';
import type { HeldWorkGroup } from '@bolusi/schemas';
import { Banner, Button, ConfirmDialog, Dialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { heldSections, heldLine, type HeldWork } from '../held-work.js';
import { tn } from '../i18n.js';

export function HeldWorkPanel({
  held,
  readAt,
  testId,
}: {
  readonly held: HeldWork;
  readonly readAt: number;
  readonly testId: string;
}): React.JSX.Element | null {
  const [open, setOpen] = useState<HeldWorkGroup | null>(null);
  const [declining, setDeclining] = useState<HeldWorkGroup | null>(null);
  if (held.groups.length === 0 && !held.failed && held.stillRefused === 0) return null;
  const id = `${testId}.heldWork`;
  return (
    <section className="flex flex-col gap-2 px-6 pb-4" data-testid={id}>
      <h2 className="flex items-center gap-2 text-body font-semibold text-text">
        {tn('repair.attention.heldWork.title')}
        <span className="tabular rounded-full bg-surface-alt px-2 text-small font-semibold text-text-muted">
          {held.groups.length}
        </span>
      </h2>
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
      {held.groups.length === 0 ? null : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {held.groups.map((group) => {
            const line = heldLine(group, readAt);
            return (
              <li key={`${group.deviceId}:${group.userId}:${group.storeId}`}>
                <button
                  type="button"
                  disabled={held.busy}
                  onClick={() => setOpen(group)}
                  className="flex w-full items-start gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default"
                  data-testid={`${id}.${group.userId}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-body font-semibold text-text">{line.what}</span>
                    <span className="text-small text-text-muted">
                      {[line.on, line.note].filter((part) => part !== null).join(' · ')}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end">
                    <span className="tabular text-body font-semibold text-text">{line.value}</span>
                    <span className="text-small text-text-muted">{line.meta}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Dialog
        open={open !== null}
        onRequestClose={() => setOpen(null)}
        title={open?.userName ?? ''}
        description={
          open === null
            ? undefined
            : tn('repair.attention.heldWork.made', {
                device: heldLine(open, readAt).on ?? '',
                name: open.userName,
              })
        }
        closeLabel={t('core.action.close')}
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
                  void held.decide(group, 'accept');
                }}
                data-testid={`${id}.accept`}
              />
            </>
          )
        }
        testId={`${id}.open`}
      >
        {open === null ? null : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-4" data-testid={`${id}.open.changes`}>
              {heldSections(open, readAt).map((section) => (
                <section key={section.subject ?? ''} className="flex flex-col gap-2">
                  {section.heading === null ? null : (
                    <h3 className="text-small font-semibold text-text-muted">{section.heading}</h3>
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
                        {row.amount === null ? null : (
                          <span className="tabular shrink-0 text-body font-semibold text-text">
                            {row.amount}
                          </span>
                        )}
                        <span className="tabular w-28 shrink-0 text-right text-small text-text-muted">
                          {row.when}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            <p className="text-body text-text">{tn('repair.attention.heldWork.ask')}</p>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={declining !== null}
        title={tn('repair.attention.heldWork.declineAsk', { name: declining?.userName ?? '' })}
        message={tn('repair.attention.heldWork.declineBody')}
        confirmLabel={tn('repair.attention.heldWork.decline')}
        cancelLabel={t('core.action.cancel')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          const group = declining;
          setDeclining(null);
          if (group !== null) void held.decide(group, 'decline');
        }}
        onCancel={() => setDeclining(null)}
        testId={`${id}.declineAsk`}
      />
    </section>
  );
}
