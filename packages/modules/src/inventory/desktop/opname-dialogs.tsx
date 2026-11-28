// Stock opname's tasks on the counter PC, each a dialog: start one, end the counting, send parts back
// for a recount, approve, or cancel. The drafts and checks are the phone's (opname/view).
import { formatMoney } from '@bolusi/i18n';
import { ChoiceList, Switch, TextArea, ToggleChip } from '@bolusi/ui-web';
import { useState } from 'react';

import { useActionRunner } from '../../screen-kit/index.js';
import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import { MAX_OPNAME_NOTE } from '../opname/operations.js';
import type { OpnameRow } from '../opname/queries.js';
import {
  EMPTY_START,
  approveProblem,
  canStart,
  startChanged,
  startInput,
  startableCategories,
  type StartDraft,
} from '../opname/view.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';

function discardCopy(): DiscardCopy {
  return {
    title: ti('inventory.opname.discard.title'),
    message: ti('inventory.opname.discard.message'),
    confirm: ti('inventory.discard.confirm'),
    keep: ti('inventory.discard.keep'),
  };
}

function NoteField({
  label,
  value,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TextArea
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={MAX_OPNAME_NOTE}
      rows={2}
      data-testid={testId}
    />
  );
}

// ── start ──────────────────────────────────────────────────────────────────────────────────────

export function StartOpnameDialog({
  onClose,
  onDone,
}: {
  readonly onClose: () => void;
  readonly onDone: (opnameId: string) => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [draft, setDraft] = useState<StartDraft>(EMPTY_START);
  const categories = useInventoryQuery(
    async (rt) => startableCategories((await rt.query('listCategories', {})).rows),
    'desk.opname.start.categories',
  );
  const testId = 'inventory.desk.opname.start';
  const ready = canStart(draft);
  const start = (): void => {
    void runner
      .run(async () => (await runtime.run('startOpname', startInput(draft))).opnameId)
      .then((opnameId) => {
        if (opnameId !== undefined) onDone(opnameId);
      });
  };
  const toggle = (categoryId: string): void =>
    setDraft({
      ...draft,
      categoryIds: draft.categoryIds.includes(categoryId)
        ? draft.categoryIds.filter((id) => id !== categoryId)
        : [...draft.categoryIds, categoryId],
    });
  return (
    <TaskDialog
      title={ti('inventory.opname.start.title')}
      runner={runner}
      dirty={startChanged(draft)}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.start.submit')}
      onSubmit={start}
      submitDisabled={!ready}
      hint={ready ? ti('inventory.opname.start.hint') : ti('inventory.opname.start.pickFirst')}
      size="md"
      testId={testId}
    >
      <div>
        <p className="mb-2 text-small font-semibold text-text">
          {ti('inventory.opname.start.what')}
        </p>
        <ChoiceList
          options={[
            { value: 'whole', label: ti('inventory.opname.start.whole') },
            { value: 'pick', label: ti('inventory.opname.start.pick') },
          ]}
          value={draft.whole ? 'whole' : 'pick'}
          onChange={(value) => setDraft({ ...draft, whole: value === 'whole' })}
          label={ti('inventory.opname.start.what')}
          testId={`${testId}.what`}
        />
      </div>
      {draft.whole ? null : (
        <div role="group" aria-label={ti('inventory.opname.start.categories')}>
          <p className="mb-2 text-small font-semibold text-text">
            {ti('inventory.opname.start.categories')}
          </p>
          <div className="flex flex-wrap gap-2" data-testid={`${testId}.categories`}>
            {(categories.status === 'ready' ? categories.data : []).map((category) => (
              <ToggleChip
                key={category.id}
                label={category.name}
                selected={draft.categoryIds.includes(category.id)}
                onToggle={() => toggle(category.id)}
                testId={`${testId}.category.${category.id}`}
              />
            ))}
          </div>
        </div>
      )}
      <NoteField
        label={ti('inventory.opname.start.note')}
        value={draft.note}
        onChange={(note) => setDraft({ ...draft, note })}
        testId={`${testId}.note`}
      />
    </TaskDialog>
  );
}

// ── end counting ───────────────────────────────────────────────────────────────────────────────

export function SubmitOpnameDialog({
  opname,
  onClose,
  onDone,
}: {
  readonly opname: OpnameRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const left = opname.partCount - opname.countedCount;
  const submit = (): void => {
    void runner
      .run(async () => runtime.run('submitOpname', { opnameId: opname.id }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return (
    <TaskDialog
      title={ti('inventory.opname.submit.title')}
      runner={runner}
      dirty={false}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.submit.action')}
      onSubmit={submit}
      testId="inventory.desk.opname.submit"
    >
      <p className="text-body text-text">
        {left > 0
          ? ti('inventory.opname.submit.message', { count: left })
          : ti('inventory.opname.submit.messageAll')}
      </p>
    </TaskDialog>
  );
}

// ── recount ────────────────────────────────────────────────────────────────────────────────────

export function RecountDialog({
  opnameId,
  itemIds,
  onClose,
  onDone,
}: {
  readonly opnameId: string;
  readonly itemIds: readonly string[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  const testId = 'inventory.desk.opname.recount';
  const ask = (): void => {
    void runner
      .run(async () => runtime.run('askOpnameRecount', { opnameId, itemIds: [...itemIds], note }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return (
    <TaskDialog
      title={ti('inventory.opname.recount.title')}
      runner={runner}
      dirty={note.trim() !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.recount.submit')}
      onSubmit={ask}
      testId={testId}
    >
      <p className="text-body text-text">
        {ti('inventory.opname.recount.message', { count: itemIds.length })}
      </p>
      <NoteField
        label={ti('inventory.opname.recount.note')}
        value={note}
        onChange={setNote}
        testId={`${testId}.note`}
      />
    </TaskDialog>
  );
}

// ── approve ────────────────────────────────────────────────────────────────────────────────────

export function ApproveOpnameDialog({
  opname,
  onClose,
  onDone,
}: {
  readonly opname: OpnameRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [missingAsZero, setMissingAsZero] = useState(false);
  const [note, setNote] = useState('');
  const testId = 'inventory.desk.opname.approve';
  const outlook = useInventoryQuery(
    async (rt) => {
      const [review, plan] = await Promise.all([
        rt.query('opnameReview', { opnameId: opname.id, missingAsZero }),
        rt.query('opnameApprovalPlan', { opnameId: opname.id, missingAsZero }),
      ]);
      return { review: review.rows[0] ?? null, adjusted: plan.rows[0]?.adjustments.length ?? 0 };
    },
    `desk.opname.approve:${opname.id}:${String(missingAsZero)}`,
  );
  const ready = outlook.status === 'ready' ? outlook.data : null;
  // An owner has no limit; a Manajer approves within theirs, and never an opname they counted in.
  const limit = runtime.limitOf(INVENTORY_PERMISSION.approveOpname);
  const countedHere = opname.counters.some((counter) => counter.userId === runtime.userId);
  const loss = ready?.review?.lossValue ?? null;
  const problem = approveProblem(opname, missingAsZero);
  const blocked =
    problem !== null
      ? ti(`inventory.opname.approve.problem.${problem}`)
      : limit !== null && countedHere
        ? ti('inventory.opname.approve.ownCount')
        : limit !== null && loss !== null && loss > limit
          ? ti('inventory.opname.approve.overLimit')
          : null;
  const approve = (): void => {
    void runner
      .run(async () => runtime.run('approveOpname', { opnameId: opname.id, missingAsZero, note }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  const uncounted = ready?.review?.uncountedWithStock ?? 0;
  return (
    <TaskDialog
      title={ti('inventory.opname.approve.title')}
      runner={runner}
      dirty={note.trim() !== '' || missingAsZero}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.approve.submit')}
      onSubmit={approve}
      submitDisabled={blocked !== null || ready === null}
      hint={
        blocked ??
        (limit === null
          ? null
          : ti('inventory.opname.approve.limit', { amount: formatMoney(limit) }))
      }
      size="md"
      testId={testId}
    >
      <p className="text-body text-text" data-testid={`${testId}.adjust`}>
        {ready === null
          ? ' '
          : ready.adjusted === 0
            ? ti('inventory.opname.approve.adjustNone')
            : ti('inventory.opname.approve.adjust', { count: ready.adjusted })}
      </p>
      {ready?.review === null || ready === null ? null : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-body">
          <dt className="text-text-muted">
            {ti('inventory.opname.review.missing', { count: ready.review.missingQty })}
          </dt>
          <dd className="tabular text-right text-text" data-testid={`${testId}.loss`}>
            {ready.review.lossValue === null || ready.review.lossValue === 0
              ? ''
              : formatMoney(ready.review.lossValue)}
          </dd>
          <dt className="text-text-muted">
            {ti('inventory.opname.review.found', { count: ready.review.foundQty })}
          </dt>
          <dd className="tabular text-right text-text" data-testid={`${testId}.gain`}>
            {ready.review.gainValue === null || ready.review.gainValue === 0
              ? ''
              : formatMoney(ready.review.gainValue)}
          </dd>
        </dl>
      )}
      {uncounted === 0 && !missingAsZero ? null : (
        <Switch
          label={ti('inventory.opname.approve.missingAsZero')}
          caption={ti('inventory.opname.approve.missingAsZeroCaption', { count: uncounted })}
          checked={missingAsZero}
          onChange={setMissingAsZero}
          testId={`${testId}.missingAsZero`}
        />
      )}
      <NoteField
        label={ti('inventory.opname.approve.note')}
        value={note}
        onChange={setNote}
        testId={`${testId}.note`}
      />
    </TaskDialog>
  );
}

// ── cancel ─────────────────────────────────────────────────────────────────────────────────────

export function RejectOpnameDialog({
  opnameId,
  onClose,
  onDone,
}: {
  readonly opnameId: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  const testId = 'inventory.desk.opname.reject';
  const reject = (): void => {
    void runner
      .run(async () => runtime.run('rejectOpname', { opnameId, note }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return (
    <TaskDialog
      title={ti('inventory.opname.reject.title')}
      runner={runner}
      dirty={note.trim() !== ''}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.reject.submit')}
      onSubmit={reject}
      destructive
      testId={testId}
    >
      <p className="text-body text-text">{ti('inventory.opname.reject.message')}</p>
      <NoteField
        label={ti('inventory.opname.reject.note')}
        value={note}
        onChange={setNote}
        testId={`${testId}.note`}
      />
    </TaskDialog>
  );
}
