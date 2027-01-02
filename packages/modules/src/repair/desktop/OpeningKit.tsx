/**
 * "Utang dan bon lama" on the PC's Kas › Uang saat ini: what the store owed and was owed before Bolusi,
 * one list per kind, an entry cancelled in a dialog, and the import of a sheet in a dialog (pick,
 * check, enter). The lists, the import and the cancel are shared with the phone (opening-kit.tsx).
 */
import { formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, TextField } from '@bolusi/ui-web';
import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';

import { useActionRunner, useDoneNote, useListDownload } from '../../screen-kit/index.js';
import { ActionError, TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';

import { tn } from '../i18n.js';
import {
  OPENING_KIND_LABEL,
  openingEntryFigure,
  plannedNote,
  useOpeningAnswer,
  useOpeningCancel,
  useOpeningImport,
  useOpeningKit,
  type OpeningEntry,
  type OpeningImport,
  type PlannedRow,
} from '../opening-kit.js';

type Open = { readonly kind: 'cancel'; readonly entry: OpeningEntry } | { readonly kind: 'import' };

const discardCopy = (): DiscardCopy => ({
  title: tn('repair.opening.discard.title'),
  message: tn('repair.opening.discard.message'),
  confirm: tn('repair.opening.discard.confirm'),
  keep: tn('repair.opening.discard.keep'),
});

export function OpeningKitPanel(): React.JSX.Element {
  const state = useOpeningKit();
  const importer = useOpeningImport();
  const answer = useOpeningAnswer();
  const [open, setOpen] = useState<Open | null>(null);
  const { note: notice, say: setNotice } = useDoneNote();
  const testId = 'repair.desk.opening';
  const show = (next: Open | null): void => {
    setNotice(null);
    setOpen(next);
  };
  const closeImport = (): void => {
    importer.reset();
    setOpen(null);
  };
  return (
    <section
      className="flex flex-col gap-6 border-t border-border pt-6 first:border-t-0 first:pt-0"
      data-testid={testId}
    >
      <div className="flex items-start justify-between gap-4">
        <header className="flex min-w-0 flex-col gap-1">
          <h2 className="text-title font-bold text-text">{tn('repair.opening.title')}</h2>
          <p className="text-body text-text-muted">{tn('repair.opening.help')}</p>
        </header>
        {/* While the page asks, bringing them in is the "yes" beside the question. */}
        {answer.asks || answer.answeredBy !== null ? null : (
          <Button
            label={tn('repair.opening.import')}
            icon={FileUp}
            variant="secondary"
            className="shrink-0"
            onClick={() => show({ kind: 'import' })}
            data-testid={`${testId}.import`}
          />
        )}
      </div>
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <ActionError errorCode={answer.runner.errorCode} onDismiss={answer.runner.clearError} />
      {answer.asks ? (
        <div className="flex flex-wrap items-center gap-3" data-testid={`${testId}.ask`}>
          <p className="mr-1 text-body font-semibold text-text">
            {tn('repair.opening.answer.ask')}
          </p>
          <Button
            label={tn('repair.opening.answer.some')}
            icon={FileUp}
            variant="secondary"
            onClick={() => show({ kind: 'import' })}
            data-testid={`${testId}.import`}
          />
          <Button
            label={tn('repair.opening.answer.none')}
            variant="secondary"
            disabled={answer.runner.busy}
            onClick={() => answer.answer(true)}
            data-testid={`${testId}.answerNone`}
          />
        </div>
      ) : answer.answeredBy !== null ? (
        <div className="flex items-center gap-4" data-testid={`${testId}.answered`}>
          <p className="min-w-0 text-body text-text">
            <span className="block font-semibold">{tn('repair.opening.answer.stands')}</span>
            <span className="block text-small text-text-muted">{answer.answeredBy}</span>
          </p>
          <Button
            label={tn('repair.opening.answer.change')}
            variant="text"
            disabled={answer.runner.busy}
            onClick={() => answer.answer(false)}
            data-testid={`${testId}.answerChange`}
          />
        </div>
      ) : state.status === 'ready' && state.data.length === 0 ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.none`}>
          {tn('repair.opening.none')}
        </p>
      ) : null}
      {state.status !== 'ready'
        ? null
        : state.data.map((section) => (
            <section
              key={section.kind}
              className="flex flex-col gap-3"
              data-testid={`${testId}.${section.kind}`}
            >
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-heading font-semibold text-text">{section.title}</h3>
                {section.standing === null ? null : (
                  <span
                    className="tabular text-body font-semibold text-text"
                    data-testid={`${testId}.${section.kind}.standing`}
                  >
                    {section.standing}
                  </span>
                )}
              </div>
              {section.entries.length === 0 ? (
                <p className="text-body text-text-muted">{tn('repair.opening.empty')}</p>
              ) : (
                <ul
                  aria-label={section.title}
                  className="rounded-md border border-border bg-surface"
                >
                  {section.entries.map((entry) => (
                    <li
                      key={entry.id}
                      className="border-b border-border last:border-b-0"
                      data-testid={`${testId}.row.${entry.id}`}
                    >
                      {entry.canCancel ? (
                        <button
                          type="button"
                          onClick={() => show({ kind: 'cancel', entry })}
                          className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                        >
                          <EntryLine entry={entry} />
                        </button>
                      ) : (
                        <div className="flex w-full items-center justify-between gap-4 px-4 py-3">
                          <EntryLine entry={entry} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
      {open === null ? null : open.kind === 'cancel' ? (
        <CancelDialog
          entry={open.entry}
          onDone={(saved) => {
            setNotice(saved);
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      ) : (
        <ImportDialog
          importer={importer}
          onClose={closeImport}
          onAllSaved={(saved) => {
            closeImport();
            setNotice(saved);
          }}
        />
      )}
    </section>
  );
}

function EntryLine({ entry }: { readonly entry: OpeningEntry }): React.JSX.Element {
  return (
    <>
      <span className="flex min-w-0 flex-col">
        <span className="break-words text-body font-semibold text-text">{entry.name}</span>
        {entry.facts === '' ? null : (
          <span className="text-caption text-text-muted">{entry.facts}</span>
        )}
      </span>
      <span
        className={
          entry.state === 'owed'
            ? 'tabular shrink-0 text-body font-semibold text-text'
            : 'shrink-0 text-body text-text-muted'
        }
      >
        {openingEntryFigure(entry)}
      </span>
    </>
  );
}

function CancelDialog({
  entry,
  onDone,
  onClose,
}: {
  readonly entry: OpeningEntry;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useOpeningCancel(entry);
  const testId = 'repair.desk.openingCancel';
  return (
    <TaskDialog
      title={form.title}
      description={tn('repair.opening.cancelBody')}
      runner={form.runner}
      dirty={form.reason !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tn('repair.opening.cancel')}
      destructive
      onSubmit={() => form.save(onDone)}
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col">
          <span className="text-small text-text-muted">{tn(OPENING_KIND_LABEL[entry.kind])}</span>
          <span className="break-words text-heading font-semibold text-text">{entry.name}</span>
          <span className="tabular text-title font-bold text-text">
            {formatMoney(entry.amount)}
          </span>
        </div>
        <TextField
          label={tn('repair.opening.cancelReason')}
          value={form.reason}
          onChange={(event) => form.setReason(event.target.value)}
          maxLength={200}
          error={form.reasonError ?? undefined}
          autoComplete="off"
          data-testid={`${testId}.reason`}
        />
      </div>
    </TaskDialog>
  );
}

function ImportDialog({
  importer,
  onClose,
  onAllSaved,
}: {
  readonly importer: OpeningImport;
  readonly onClose: () => void;
  readonly onAllSaved: (notice: string) => void;
}): React.JSX.Element {
  // The import runs its own rows one by one; this runner only carries the dialog's frame.
  const runner = useActionRunner();
  const example = useListDownload(importer.example, false);
  const testId = 'repair.desk.openingImport';
  const title = tn('repair.opening.import');
  const discard = discardCopy();
  const input = useRef<HTMLInputElement>(null);
  // The browser's file input, unless the platform brings its own picker (the preview does).
  const pick = (): void => {
    if (importer.canPick) void importer.pick();
    else input.current?.click();
  };

  if (importer.phase === 'pick' || importer.phase === 'reading') {
    return (
      <TaskDialog
        title={title}
        runner={runner}
        dirty={false}
        discard={discard}
        onClose={onClose}
        submitLabel={
          importer.phase === 'reading' ? tn('repair.opening.reading') : tn('repair.opening.pick')
        }
        submitDisabled={importer.phase === 'reading'}
        onSubmit={pick}
        size="md"
        testId={testId}
      >
        <input
          ref={input}
          type="file"
          accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file === undefined) return;
            void file
              .arrayBuffer()
              .then((buffer) => importer.read({ name: file.name, bytes: new Uint8Array(buffer) }));
          }}
          data-testid={`${testId}.file`}
        />
        <div className="flex flex-col gap-4">
          <p className="text-body text-text">
            {tn('repair.opening.pickBody')}
            {example === null ? null : (
              <>
                {' '}
                <button
                  type="button"
                  onClick={example.start}
                  className="inline-block min-h-6 cursor-pointer font-semibold text-primary hover:underline"
                  data-testid={`${testId}.example`}
                >
                  {example.busy ? example.label : tn('repair.opening.example')}
                </button>
              </>
            )}
          </p>
          {importer.fileProblem === null ? null : (
            <p className="text-body text-danger" role="alert" data-testid={`${testId}.problem`}>
              {importer.fileProblem}
            </p>
          )}
        </div>
      </TaskDialog>
    );
  }

  if (importer.phase === 'done' && importer.result !== null) {
    const { saved, refused } = importer.result;
    return (
      <TaskDialog
        title={title}
        runner={runner}
        dirty={false}
        discard={discard}
        onClose={onClose}
        submitLabel={t('core.action.close')}
        onSubmit={onClose}
        size="md"
        testId={testId}
      >
        <div className="flex flex-col gap-4">
          <p className="text-heading font-semibold text-text" data-testid={`${testId}.saved`}>
            {tn('repair.opening.saved', { count: String(saved) })}
          </p>
          {refused.length === 0 ? null : (
            <section className="flex flex-col gap-2" data-testid={`${testId}.refused`}>
              <h3 className="text-body font-semibold text-text">
                {tn('repair.opening.refused', { count: String(refused.length) })}
              </h3>
              <ul className="rounded-md border border-border">
                {refused.map((row) => (
                  <li
                    key={row.row}
                    className="flex flex-col border-b border-border px-4 py-2 last:border-b-0"
                    data-testid={`${testId}.refused.${String(row.row)}`}
                  >
                    <span className="text-body text-text">
                      {tn('repair.opening.row', { row: String(row.row) })}
                    </span>
                    <span className="text-caption text-text-muted">{row.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </TaskDialog>
    );
  }

  const fix = importer.rows.filter((row) => row.action === 'fix');
  const exists = importer.rows.filter((row) => row.action === 'exists');
  const renamed = importer.rows.filter((row) => row.action === 'add' && row.savedAs !== null);
  const saving = importer.phase === 'saving';
  return (
    <TaskDialog
      title={tn('repair.opening.check')}
      description={importer.fileName ?? undefined}
      runner={runner}
      dirty={false}
      discard={discard}
      // An import half way through entering rows finishes before the dialog goes.
      onClose={saving ? () => undefined : onClose}
      submitLabel={
        saving && importer.progress !== null
          ? tn('repair.opening.progress', {
              done: String(importer.progress.done),
              total: String(importer.progress.total),
            })
          : tn('repair.opening.run', { count: String(importer.addCount) })
      }
      submitDisabled={saving || importer.addCount === 0}
      onSubmit={() => void importer.run(onAllSaved)}
      hint={importer.addCount === 0 ? null : tn('repair.opening.noCash')}
      size="lg"
      testId={testId}
    >
      <div className="flex flex-col gap-6">
        {fix.length === 0 ? null : (
          <PlannedRows
            title={tn('repair.opening.group.fix')}
            note={tn('repair.opening.fixHint')}
            rows={fix}
            testId={`${testId}.fix`}
          />
        )}
        {renamed.length === 0 ? null : (
          <PlannedRows
            title={tn('repair.opening.group.renamed')}
            rows={renamed}
            testId={`${testId}.renamed`}
          />
        )}
        <section className="flex flex-col gap-2" data-testid={`${testId}.add`}>
          <h3 className="text-body font-semibold text-text">
            {tn('repair.opening.group.add')} ({String(importer.addCount)})
          </h3>
          {importer.adding.length === 0 ? (
            <p className="text-body text-text-muted">{tn('repair.opening.empty')}</p>
          ) : (
            <ul className="rounded-md border border-border">
              {importer.adding.map((group) => (
                <li
                  key={group.kind}
                  className="flex items-center justify-between gap-4 border-b border-border px-4 py-2 last:border-b-0"
                  data-testid={`${testId}.add.${group.kind}`}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body text-text">
                      {tn(OPENING_KIND_LABEL[group.kind])}
                    </span>
                    <span className="text-caption text-text-muted">{group.facts}</span>
                  </span>
                  <span className="tabular text-body font-semibold text-text">
                    {formatMoney(group.total)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {exists.length === 0 ? null : (
          <PlannedRows
            title={tn('repair.opening.group.exists')}
            rows={exists}
            testId={`${testId}.exists`}
          />
        )}
      </div>
    </TaskDialog>
  );
}

function PlannedRows({
  title,
  note,
  rows,
  testId,
}: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly rows: readonly PlannedRow[];
  readonly testId: string;
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h3 className="text-body font-semibold text-text">
        {title} ({String(rows.length)})
      </h3>
      {note === undefined ? null : <p className="text-small text-text-muted">{note}</p>}
      <ul className="rounded-md border border-border">
        {rows.map((row) => (
          <li
            key={row.sheet.row}
            className="grid grid-cols-[minmax(80px,auto)_minmax(0,1fr)] gap-x-4 border-b border-border px-4 py-2 last:border-b-0"
            data-testid={`${testId}.${String(row.sheet.row)}`}
          >
            <span className="text-body text-text-muted">
              {tn('repair.opening.row', { row: String(row.sheet.row) })}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="break-words text-body text-text">
                {row.sheet.name === '' ? '-' : row.sheet.name}
              </span>
              {plannedNote(row) === null ? null : (
                <span className="text-caption text-text-muted">{plannedNote(row)}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
