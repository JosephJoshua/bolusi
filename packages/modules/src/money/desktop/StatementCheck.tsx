/**
 * File mutasi on the counter PC: the phone's step (money/screens/StatementCheck.tsx) as a dialog
 * over the worklist it ticks off.
 */
import { formatMoney } from '@bolusi/i18n';
import { Banner, Button, ChoiceList, Spinner, Switch } from '@bolusi/ui-web';
import { CircleAlert, CircleCheck, CircleDashed, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';

import { tm } from '../i18n.js';
import { useMethodAccess } from '../methods.js';
import { useStatementCheck, type StatementRow } from '../statement-check.js';

import { MoneyDialog } from './parts.js';
import { MethodDialog } from './PaymentMethods.js';

export function StatementCheckDialog({
  now,
  onClose,
  onDone,
}: {
  readonly now: () => number;
  readonly onClose: () => void;
  readonly onDone: (note: string) => void;
}): React.JSX.Element {
  const check = useStatementCheck(now, onDone);
  const { result, runner, bank, banks, qris } = check;
  const input = useRef<HTMLInputElement>(null);
  const testId = 'money.desk.statement';
  // The browser's file input, unless the platform brings its own picker (the preview app does).
  const pick = (): void => (check.pick === undefined ? input.current?.click() : check.pick());
  const count = result?.found.length ?? 0;
  const saves = count > 0;
  const [listed, setListed] = useState(false);
  const none = check.ready && banks.length === 0;
  const [adding, setAdding] = useState(false);
  const access = useMethodAccess();
  const mayAdd = none && (access.store || access.central);
  const pickLabel = tm(
    check.problem === null ? 'money.statement.pick' : 'money.statement.pickOther',
  );
  // Adding the missing account comes back here with it.
  if (adding) {
    const back = (): void => setAdding(false);
    return <MethodDialog firstKind="transfer" onDone={back} onClose={back} />;
  }
  return (
    <MoneyDialog
      title={tm('money.statement.title')}
      runner={runner}
      dirty={false}
      onClose={onClose}
      submitLabel={
        none
          ? tm(mayAdd ? 'money.statement.addAccount' : 'money.statement.close')
          : saves
            ? (check.progress ?? tm('money.statement.save', { count }))
            : result !== null
              ? tm('money.statement.byHand')
              : pickLabel
      }
      onSubmit={
        saves
          ? check.save
          : mayAdd
            ? () => setAdding(true)
            : none || result !== null
              ? onClose
              : pick
      }
      nothingToKeep={none && !mayAdd}
      submitDisabled={!check.ready || (!none && bank === null)}
      hint={check.ready && !none && bank === null ? tm('money.statement.accountFirst') : null}
      secondary={
        result !== null
          ? { label: tm('money.statement.change'), onClick: pick, testId: `${testId}.other` }
          : undefined
      }
      size="md"
      testId={testId}
    >
      <input
        ref={input}
        type="file"
        accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file === undefined) return;
          void file
            .arrayBuffer()
            .then((buffer) => check.read({ name: file.name, bytes: new Uint8Array(buffer) }));
        }}
        data-testid={`${testId}.file`}
      />
      {!check.ready ? (
        <Spinner size={24} />
      ) : none ? (
        <p className="text-body text-text" data-testid={`${testId}.noAccount`}>
          {tm(mayAdd ? 'money.statement.noAccount' : 'money.statement.noAccountAsk')}
        </p>
      ) : result === null ? (
        <div className="flex flex-col gap-4">
          {check.problem === null ? null : (
            <div data-testid={`${testId}.problem`}>
              <Banner tone="danger" message={check.problem} />
            </div>
          )}
          <div>
            <ol className="list-decimal pl-5 text-body text-text marker:font-semibold marker:text-primary">
              <li>{tm('money.statement.stepDownload')}</li>
              <li>{tm('money.statement.stepPick')}</li>
            </ol>
            <p className="mt-1 text-small text-text-muted">{tm('money.statement.private')}</p>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-small font-semibold text-text-muted">
              {tm(banks.length === 1 ? 'money.statement.account' : 'money.statement.which')}
            </p>
            {banks.length === 1 ? (
              <p className="text-body font-semibold text-text">{bank?.name}</p>
            ) : (
              <ChoiceList
                label={tm('money.statement.which')}
                options={banks.map(({ id, name }) => ({ value: id, label: name }))}
                value={bank?.id ?? null}
                onChange={check.setBank}
                testId={`${testId}.account`}
              />
            )}
            {check.sharedNote === null ? null : (
              <p className="text-small text-text-muted" data-testid={`${testId}.shared`}>
                {check.sharedNote}
              </p>
            )}
          </div>
          {qris.length === 0 || bank === null ? null : (
            <div className="flex flex-col gap-2">
              <p className="text-small font-semibold text-text-muted">
                {tm('money.statement.qris')}
              </p>
              {qris.map((row) => (
                <Switch
                  key={row.id}
                  label={row.name}
                  checked={row.on}
                  onChange={(on) => check.setQris(row.id, on)}
                  testId={`${testId}.qris.${row.id}`}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div>
            <p className="text-heading font-semibold text-text" data-testid={`${testId}.heading`}>
              {check.heading}
            </p>
            <p className="text-small text-text-muted">{check.period}</p>
            {check.othersNote === null ? null : (
              <p className="mt-1 text-small text-text" data-testid={`${testId}.othersNote`}>
                {check.othersNote}
              </p>
            )}
            {check.behind === null ? null : (
              <p className="mt-1 flex items-start gap-2 text-small text-text-muted">
                <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
                {check.behind}
              </p>
            )}
            {check.leftOut === null ? null : (
              <div className="mt-1 flex items-start justify-between gap-4">
                <p
                  className="flex min-w-0 items-start gap-2 text-small text-text-muted"
                  data-testid={`${testId}.leftOut`}
                >
                  <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
                  {check.leftOut}
                </p>
                <Button
                  label={tm('money.statement.pickQris')}
                  size="sm"
                  onClick={check.again}
                  disabled={runner.busy}
                  data-testid={`${testId}.pickQris`}
                />
              </div>
            )}
            {check.matched === null ? null : (
              <div data-testid={`${testId}.found`}>
                <div className="mt-2 flex items-center justify-between gap-4">
                  <p className="flex min-w-0 items-center gap-2 text-body font-semibold text-success">
                    <CircleCheck size={16} aria-hidden className="shrink-0" />
                    {check.matched}
                  </p>
                  <Button
                    label={tm(listed ? 'money.statement.hide' : 'money.statement.show')}
                    size="sm"
                    aria-expanded={listed}
                    onClick={() => setListed(!listed)}
                    data-testid={`${testId}.found.show`}
                  />
                </div>
                {listed ? (
                  <Payments label={check.matched} rows={result.found} testId={`${testId}.found`} />
                ) : null}
              </div>
            )}
          </div>
          <Left
            missing
            title={tm('money.statement.absent')}
            hint={tm('money.statement.absentHint')}
            rows={result.absent}
            testId={`${testId}.absent`}
          />
          <Left
            title={tm('money.statement.rest')}
            hint={tm('money.statement.restHint')}
            rows={result.rest}
            testId={`${testId}.rest`}
          />
        </div>
      )}
    </MoneyDialog>
  );
}

function Left({
  missing = false,
  title,
  hint,
  rows,
  testId,
}: {
  readonly missing?: boolean;
  readonly title: string;
  readonly hint: string;
  readonly rows: readonly StatementRow[];
  readonly testId: string;
}): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <section data-testid={testId}>
      <h3 className="flex items-center gap-2 text-body font-semibold text-text">
        {missing ? (
          <CircleAlert size={16} aria-hidden className="shrink-0 text-danger" />
        ) : (
          <CircleDashed size={16} aria-hidden className="shrink-0 text-text-muted" />
        )}
        {`${title} (${String(rows.length)})`}
      </h3>
      <p className="text-small text-text-muted">{hint}</p>
      <Payments label={title} rows={rows} testId={testId} />
    </section>
  );
}

function Payments({
  label,
  rows,
  testId,
}: {
  readonly label: string;
  readonly rows: readonly StatementRow[];
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul aria-label={label} className="mt-2 rounded-md border border-border bg-surface">
      {rows.map(({ entry, line }) => (
        <li
          key={entry.id}
          className="flex items-start justify-between gap-4 border-b border-border px-4 py-3 last:border-b-0"
          data-testid={`${testId}.${entry.id}`}
        >
          <span className="min-w-0">
            <span className="block break-words text-body font-semibold text-text">
              {line.title}
            </span>
            <span className="tabular block break-words text-small text-text">
              {line.facts.join(' \u00b7 ')}
            </span>
            {line.takenBy === null ? null : (
              <span className="block break-words text-small text-text-muted">{line.takenBy}</span>
            )}
          </span>
          <span className="tabular shrink-0 text-body font-semibold text-text">
            {formatMoney(entry.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}
