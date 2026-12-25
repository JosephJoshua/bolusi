// Stock opname's tasks on the counter PC, each a dialog: start one, end the counting, send parts back
// for a recount, approve, or cancel. Their rules and commands live in the shared opname/actions.
import { formatMoney } from '@bolusi/i18n';
import { Banner, ChoiceList, ChipGrid, Switch, TextArea } from '@bolusi/ui-web';
import type { DocumentPrinter } from '../../screen-kit/index.js';
import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import {
  useApproveOpname,
  useAskOpnameRecount,
  usePrintOpnameSheet,
  useRejectOpname,
  useStartOpname,
  submitQuestion,
  useSubmitOpname,
} from '../opname/actions.js';
import { MAX_OPNAME_NOTE } from '../opname/operations.js';
import type { OpnameRow, OpnameSheetLine } from '../opname/queries.js';
import { SHEET_FILTERS } from '../opname/view.js';
import type { CategoryRow } from '../queries.js';

export function discardCopy(): DiscardCopy {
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
  const { runner, draft, setDraft, toggleCategory, categories, ready, dirty, start } =
    useStartOpname(onDone);
  const testId = 'inventory.desk.opname.start';
  return (
    <TaskDialog
      title={ti('inventory.opname.start.title')}
      runner={runner}
      dirty={dirty}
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
        <div>
          <p className="mb-2 text-small font-semibold text-text">
            {ti('inventory.opname.start.categories')}
          </p>
          <ChipGrid
            label={ti('inventory.opname.start.categories')}
            options={categories.map((category) => ({ value: category.id, label: category.name }))}
            isSelected={(id) => draft.categoryIds.includes(id)}
            onToggle={toggleCategory}
            testId={`${testId}.categories`}
            testIdOf={(id) => `${testId}.category.${id}`}
          />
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

// ── print a sheet ──────────────────────────────────────────────────────────────────────────────

export function PrintSheetDialog({
  opname,
  lines,
  categories,
  printer,
  onClose,
  onDone,
}: {
  readonly opname: OpnameRow;
  readonly lines: readonly OpnameSheetLine[];
  readonly categories: readonly Pick<CategoryRow, 'id' | 'name'>[];
  readonly printer: DocumentPrinter;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = usePrintOpnameSheet(opname, lines, categories, printer, onDone);
  const testId = 'inventory.desk.opname.print';
  return (
    <TaskDialog
      title={ti('inventory.opname.paper.title')}
      runner={form.runner}
      dirty={false}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.paper.submit')}
      onSubmit={form.print}
      submitDisabled={form.countOf(form.which) === 0}
      hint={ti('inventory.opname.paper.hint')}
      size="md"
      testId={testId}
    >
      {form.problem === null ? null : <Banner tone="danger" message={form.problem} />}
      <div>
        <p className="mb-2 text-small font-semibold text-text">
          {ti('inventory.opname.paper.which')}
        </p>
        <ChoiceList
          options={SHEET_FILTERS.filter((value) => value === 'all' || form.countOf(value) > 0).map(
            (value) => ({
              value,
              label: `${ti(`inventory.opname.sheet.filter.${value}`)} (${String(form.countOf(value))})`,
            }),
          )}
          value={form.which}
          onChange={form.setWhich}
          label={ti('inventory.opname.paper.which')}
          testId={`${testId}.which`}
        />
      </div>
    </TaskDialog>
  );
}

// ── end counting ───────────────────────────────────────────────────────────────────────────────

export function SubmitOpnameDialog({
  opname,
  onClose,
  onRecounts,
  onDone,
}: {
  readonly opname: OpnameRow;
  readonly onClose: () => void;
  /** Show the parts still waiting for their recount. */
  readonly onRecounts: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { runner, submit } = useSubmitOpname(opname.id, onDone);
  const { message, blocked } = submitQuestion(opname);
  return (
    <TaskDialog
      title={ti('inventory.opname.submit.title')}
      runner={runner}
      dirty={false}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti(
        blocked ? 'inventory.opname.submit.toRecount' : 'inventory.opname.submit.action',
      )}
      onSubmit={blocked ? onRecounts : submit}
      testId="inventory.desk.opname.submit"
    >
      <p className="text-body text-text">{message}</p>
    </TaskDialog>
  );
}

// ── recount ────────────────────────────────────────────────────────────────────────────────────

export function RecountDialog({
  opnameId,
  ended,
  itemIds,
  onClose,
  onDone,
}: {
  readonly opnameId: string;
  /** Counting had ended: asking opens it again. */
  readonly ended: boolean;
  readonly itemIds: readonly string[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { runner, note, setNote, dirty, save } = useAskOpnameRecount(opnameId, itemIds, onDone);
  const testId = 'inventory.desk.opname.recount';
  return (
    <TaskDialog
      title={ti('inventory.opname.recount.title')}
      runner={runner}
      dirty={dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.recount.submit')}
      onSubmit={save}
      testId={testId}
    >
      <p className="text-body text-text">
        {[
          ti('inventory.opname.recount.message', { count: itemIds.length }),
          ...(ended ? [ti('inventory.opname.recount.reopens')] : []),
        ].join(' ')}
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
  /** `checked` false: the server has still to hold it to the approver's limit. */
  readonly onDone: (checked: boolean) => void;
}): React.JSX.Element {
  const form = useApproveOpname(opname, onDone);
  const { runner, missingAsZero, setMissingAsZero, note, setNote, limit } = form;
  const testId = 'inventory.desk.opname.approve';
  const ready = form.outlook;
  const blocked =
    form.blocked === null
      ? null
      : form.blocked === 'ownCount' || form.blocked === 'overLimit'
        ? ti(`inventory.opname.approve.${form.blocked}`)
        : ti(`inventory.opname.approve.problem.${form.blocked}`);
  const uncounted = ready?.review?.uncountedWithStock ?? 0;
  return (
    <TaskDialog
      title={ti('inventory.opname.approve.title')}
      runner={runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.approve.submit')}
      onSubmit={form.save}
      submitDisabled={blocked !== null || ready === null}
      hint={
        blocked ??
        (limit === null || form.caution === 'serverJudges'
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
      {form.caution === null ? null : (
        <div data-testid={`${testId}.caution`}>
          <Banner
            tone="warning"
            message={ti(`inventory.opname.approve.${form.caution}`, {
              amount: formatMoney(limit ?? 0),
            })}
          />
        </div>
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
  const { runner, note, setNote, dirty, save } = useRejectOpname(opnameId, onDone);
  const testId = 'inventory.desk.opname.reject';
  return (
    <TaskDialog
      title={ti('inventory.opname.reject.title')}
      runner={runner}
      dirty={dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.reject.submit')}
      onSubmit={save}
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
