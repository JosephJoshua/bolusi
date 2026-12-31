/**
 * File catatan bank on the counter PC: the phone's step (money/screens/StatementCheck.tsx) as a dialog
 * over the worklist it ticks off.
 */
import { formatMoney } from '@bolusi/i18n';
import { Banner, Button, ChoiceList, Spinner } from '@bolusi/ui-web';
import { CircleAlert, CircleCheck, CircleDashed, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';

import { tm } from '../i18n.js';
import { useMethodAccess } from '../methods.js';
import {
  lineNote,
  lineWords,
  useStatementCheck,
  type BalanceView,
  type StatementRow,
  type UnknownLine,
} from '../statement-check.js';
import type { StatementLine } from '../statement.js';

import type { PaymentAccountRow } from '../queries.js';

import { BankLineDialog } from './BankLineDialog.js';
import { AmountLine, MoneyDialog } from './parts.js';
import { MethodDialog } from './PaymentMethods.js';

export function StatementCheckDialog({
  now,
  bankId = null,
  onClose,
  onDone,
}: {
  readonly now: () => number;
  /** The bank account being checked, picked already; null where none is. */
  readonly bankId?: string | null | undefined;
  readonly onClose: () => void;
  readonly onDone: (note: string) => void;
}): React.JSX.Element {
  const check = useStatementCheck(now, onDone, bankId);
  const { result, runner, bank, banks } = check;
  const input = useRef<HTMLInputElement>(null);
  const testId = 'money.desk.statement';
  // The browser's file input, unless the platform brings its own picker (the preview app does).
  const pick = (): void => (check.pick === undefined ? input.current?.click() : check.pick());
  const count = result?.found.length ?? 0;
  const saves = count > 0;
  const [listed, setListed] = useState(false);
  const none = check.ready && banks.length === 0;
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState<PaymentAccountRow | null>(null);
  const [noting, setNoting] = useState<StatementLine | null>(null);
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
  // Its bank account said, the file is read again with its money.
  if (linking !== null) {
    const back = (): void => setLinking(null);
    return (
      <MethodDialog
        account={linking}
        onDone={() => {
          check.again();
          back();
        }}
        onClose={back}
      />
    );
  }
  const unsaid = <Unsaid check={check} onPick={setLinking} testId={`${testId}.unsaid`} />;
  if (noting !== null && bank !== null) {
    return (
      <BankLineDialog
        line={noting}
        account={bank}
        now={now}
        onClose={() => setNoting(null)}
        onDone={(words) => {
          check.noteLine(noting, words);
          setNoting(null);
        }}
      />
    );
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
            {check.includes === null ? null : (
              <p className="text-small text-text-muted" data-testid={`${testId}.includes`}>
                {tm('money.statement.includes', { names: check.includes })}
              </p>
            )}
            {unsaid}
          </div>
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
              <p className="mt-1 text-small text-text-muted" data-testid={`${testId}.leftOut`}>
                {check.leftOut}
              </p>
            )}
            {unsaid}
            {check.balance?.agrees !== false ? null : (
              <p
                className="mt-2 flex items-start gap-2 text-body font-semibold text-text"
                data-testid={`${testId}.apart`}
              >
                <TriangleAlert size={16} aria-hidden className="mt-1 shrink-0 text-warning" />
                {check.balance.words}
              </p>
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
          {check.balance === null ? null : (
            <>
              <Balance check={check} balance={check.balance} testId={`${testId}.balance`} />
              <UnknownLines
                lines={check.balance.unknown}
                busy={runner.busy}
                onNote={setNoting}
                testId={`${testId}.unknown`}
              />
            </>
          )}
        </div>
      )}
    </MoneyDialog>
  );
}

/** The QRIS and card machines nobody said an account of, and where to say it. */
function Unsaid({
  check: { unsaid, runner },
  onPick,
  testId,
}: {
  readonly check: Pick<ReturnType<typeof useStatementCheck>, 'unsaid' | 'runner'>;
  readonly onPick: (method: PaymentAccountRow) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (unsaid === null) return null;
  const { words, fix } = unsaid;
  return (
    <div className="mt-1 flex items-center justify-between gap-4">
      <p className="flex min-w-0 items-start gap-2 text-small text-text-muted" data-testid={testId}>
        <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
        {words}
      </p>
      {fix === null ? null : (
        <Button
          label={tm('money.statement.pickAccount', { name: fix.name })}
          size="sm"
          onClick={() => onPick(fix)}
          disabled={runner.busy}
          data-testid={`${testId}.pick`}
        />
      )}
    </div>
  );
}

/** The account's balance at the bank beside the books', and what they come to. */
function Balance({
  check,
  balance,
  testId,
}: {
  readonly check: Pick<ReturnType<typeof useStatementCheck>, 'recordStart' | 'runner'>;
  readonly balance: BalanceView;
  readonly testId: string;
}): React.JSX.Element {
  const { agrees, rows, start } = balance;
  const Mark = agrees === true ? CircleCheck : TriangleAlert;
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <div>
        <h3 className="text-body font-semibold text-text">{tm('money.statement.balance.title')}</h3>
        <p className="text-small text-text-muted">{balance.asOf}</p>
      </div>
      {rows.map((row) => (
        <AmountLine
          key={row.id}
          label={row.label}
          value={row.value}
          testId={`${testId}.${row.id}`}
        />
      ))}
      <p
        className={`flex items-start gap-2 ${agrees === null ? 'text-small text-text-muted' : 'text-body font-semibold text-text'}`}
        data-testid={`${testId}.verdict`}
      >
        <Mark
          size={16}
          aria-hidden
          className={`mt-1 shrink-0 ${agrees === true ? 'text-success' : 'text-warning'}`}
        />
        {balance.words}
      </p>
      {balance.unexplained === null ? null : (
        <p className="text-small text-text-muted">{balance.unexplained}</p>
      )}
      {start === null ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            label={tm('money.statement.balance.start', { amount: formatMoney(start) })}
            onClick={check.recordStart}
            disabled={check.runner.busy}
            data-testid={`${testId}.start`}
          />
          <span className="text-small text-text-muted">
            {tm('money.statement.balance.startHint')}
          </span>
        </div>
      )}
    </section>
  );
}

/** The bank's lines the books know nothing of, each with "Catat". */
function UnknownLines({
  lines,
  busy,
  onNote,
  testId,
}: {
  readonly lines: readonly UnknownLine[];
  readonly busy: boolean;
  readonly onNote: (line: StatementLine) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (lines.length === 0) return null;
  const title = `${tm('money.statement.unknown.title')} (${String(lines.length)})`;
  return (
    <section data-testid={testId}>
      <h3 className="text-body font-semibold text-text">{title}</h3>
      <p className="text-small text-text-muted">{tm('money.statement.unknown.hint')}</p>
      <ul aria-label={title} className="mt-2 rounded-md border border-border bg-surface">
        {lines.map((line) => {
          const words = lineWords(line);
          const said = lineNote(line);
          return (
            <li
              key={line.at}
              className="flex items-center gap-4 border-b border-border px-4 py-3 last:border-b-0"
              data-testid={`${testId}.${String(line.at)}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words text-body text-text">{words.text}</span>
                <span className="block text-small text-text-muted">{words.day}</span>
                {said === null ? null : <span className="block text-small text-text">{said}</span>}
              </span>
              <span className="tabular shrink-0 text-body font-semibold text-text">
                {words.amount}
              </span>
              {line.is !== null ? null : (
                <Button
                  label={tm('money.statement.unknown.note')}
                  aria-label={tm('money.statement.unknown.noteLabel', words)}
                  size="sm"
                  disabled={busy}
                  onClick={() => onNote(line)}
                  data-testid={`${testId}.${String(line.at)}.note`}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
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
