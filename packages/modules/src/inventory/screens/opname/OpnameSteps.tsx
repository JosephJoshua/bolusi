/**
 * Stock opname's tasks on the phone, each a full-screen step: start one, pick a printed sheet to
 * type in, print one, send parts back for a recount, approve, or cancel. Their rules and commands
 * live in the shared opname/actions; these only draw them.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  AmountRow,
  Banner,
  ListRow,
  Rows,
  SegmentedControl,
  SwitchRow,
  Text,
  TextInput,
  ToggleChip,
  color,
  space,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard, DocumentPrinter } from '../../../screen-kit/index.js';
import { useDiscardConfirm, type DiscardCopy } from '../../../screen-kit/screens/discard.js';
import { FlowScreen, Section, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import {
  useApproveOpname,
  useAskOpnameRecount,
  usePrintOpnameSheet,
  useRejectOpname,
  useStartOpname,
} from '../../opname/actions.js';
import { MAX_OPNAME_NOTE } from '../../opname/operations.js';
import type { OpnameRow, OpnameSheetLine, OpnameSheetPrintRow } from '../../opname/queries.js';
import { SHEET_FILTERS, sheetLabel, sheetOpensOn, type SheetFilter } from '../../opname/view.js';
import type { CategoryRow } from '../../queries.js';
import { useInventoryQuery } from '../../runtime.js';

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
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.note}>
      <TextInput
        label={label}
        value={value}
        onChangeText={onChange}
        multiline
        maxLength={MAX_OPNAME_NOTE}
        testID={testID}
      />
    </View>
  );
}

interface Guarded {
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

// ── start ──────────────────────────────────────────────────────────────────────────────────────

export function StartStep({
  chrome,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.opname.start',
}: Guarded & {
  readonly chrome: ScreenChrome;
  readonly onDone: (opnameId: string) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, draft, setDraft, toggleCategory, categories, ready, dirty, start } =
    useStartOpname(onDone);
  const discard = useDiscardConfirm({
    dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.start.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.opname.start.submit')}
      onPrimary={start}
      primaryDisabled={!ready}
      primaryHint={ti('inventory.opname.start.pickFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.label}>{ti('inventory.opname.start.what')}</Text>
      <SegmentedControl<'whole' | 'pick'>
        options={[
          { value: 'whole', label: ti('inventory.opname.start.whole') },
          { value: 'pick', label: ti('inventory.opname.start.pick') },
        ]}
        value={draft.whole ? 'whole' : 'pick'}
        onChange={(value) => setDraft({ ...draft, whole: value === 'whole' })}
        testID={`${testID}.what`}
      />
      {draft.whole ? null : (
        <View style={styles.block} testID={`${testID}.categories`}>
          <Text style={styles.label}>{ti('inventory.opname.start.categories')}</Text>
          <View style={styles.chips}>
            {categories.map((category) => (
              <ToggleChip
                key={category.id}
                label={category.name}
                selected={draft.categoryIds.includes(category.id)}
                onToggle={() => toggleCategory(category.id)}
                testID={`${testID}.category.${category.id}`}
              />
            ))}
          </View>
        </View>
      )}
      <NoteField
        label={ti('inventory.opname.start.note')}
        value={draft.note}
        onChange={(note) => setDraft({ ...draft, note })}
        testID={`${testID}.note`}
      />
      <Text style={styles.hint}>{ti('inventory.opname.start.hint')}</Text>
    </FlowScreen>
  );
}

// ── type a paper sheet in ──────────────────────────────────────────────────────────────────────

/** Which printed sheet the counts are typed from, or none (counting directly). */
export function PaperStep({
  chrome,
  opname,
  typing,
  onPick,
  onCancel,
  testID = 'inventory.opname.paper',
}: {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  readonly typing: OpnameSheetPrintRow | null;
  /** The sheet, or null to count directly, and what the count list shows for it. */
  readonly onPick: (sheet: OpnameSheetPrintRow | null, opensOn: SheetFilter) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const query = useInventoryQuery(async (rt) => {
    const [papers, sheet] = await Promise.all([
      rt.query('opnameSheets', { opnameId: opname.id }),
      rt.query('opnameSheet', { opnameId: opname.id }),
    ]);
    return { papers: papers.rows, lines: sheet.rows[0]?.lines ?? [] };
  }, `opname.papers:${opname.id}`);
  const { papers, lines } = query.status === 'ready' ? query.data : { papers: [], lines: [] };
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.paper.type')}
      dirty={false}
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Text style={styles.hint}>{ti('inventory.opname.paper.hint')}</Text>
      <Rows>
        {papers.map((paper) => (
          <ListRow
            key={paper.sheetId}
            primaryText={sheetLabel(paper)}
            selected={typing?.sheetId === paper.sheetId}
            onPress={() => onPick(paper, sheetOpensOn(lines, paper))}
            testID={`${testID}.sheet.${paper.sheetId}`}
          />
        ))}
        <ListRow
          primaryText={ti('inventory.opname.paper.live')}
          selected={typing === null}
          onPress={() => onPick(null, 'all')}
          testID={`${testID}.live`}
        />
      </Rows>
    </FlowScreen>
  );
}

// ── print a sheet ──────────────────────────────────────────────────────────────────────────────

export function PrintStep({
  chrome,
  opname,
  lines,
  printer,
  onDone,
  onCancel,
  testID = 'inventory.opname.print',
}: {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  readonly lines: readonly OpnameSheetLine[];
  readonly printer: DocumentPrinter;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const categories = useInventoryQuery(
    async (rt) => (await rt.query('listCategories', { includeArchived: true })).rows,
    'opname.print.categories',
  );
  const named: readonly Pick<CategoryRow, 'id' | 'name'>[] =
    categories.status === 'ready' ? categories.data : [];
  const form = usePrintOpnameSheet(opname, lines, named, printer, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.paper.title')}
      dirty={false}
      onBack={onCancel}
      primaryLabel={ti('inventory.opname.paper.submit')}
      onPrimary={form.print}
      primaryDisabled={form.countOf(form.which) === 0 || categories.status !== 'ready'}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {form.problem === null ? null : (
        <View style={styles.problem}>
          <Banner variant="danger" message={form.problem} testID={`${testID}.problem`} />
        </View>
      )}
      <Section title={ti('inventory.opname.paper.which')} first>
        <Rows>
          {SHEET_FILTERS.filter((value) => value === 'all' || form.countOf(value) > 0).map(
            (value) => (
              <ListRow
                key={value}
                primaryText={`${ti(`inventory.opname.sheet.filter.${value}`)} (${String(form.countOf(value))})`}
                selected={form.which === value}
                onPress={() => form.setWhich(value)}
                testID={`${testID}.which.${value}`}
              />
            ),
          )}
        </Rows>
      </Section>
      <Text style={styles.hintBelow}>{ti('inventory.opname.paper.hint')}</Text>
    </FlowScreen>
  );
}

// ── recount ────────────────────────────────────────────────────────────────────────────────────

export function RecountStep({
  chrome,
  opnameId,
  ended,
  itemIds,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.opname.recount',
}: Guarded & {
  readonly chrome: ScreenChrome;
  readonly opnameId: string;
  /** Counting had ended: asking opens it again. */
  readonly ended: boolean;
  readonly itemIds: readonly string[];
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, note, setNote, dirty, save } = useAskOpnameRecount(opnameId, itemIds, onDone);
  const discard = useDiscardConfirm({ dirty, copy: discardCopy(), onRegisterDiscardGuard, testID });
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.recount.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.opname.recount.submit')}
      onPrimary={save}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.body}>
        {[
          ti('inventory.opname.recount.message', { count: itemIds.length }),
          ...(ended ? [ti('inventory.opname.recount.reopens')] : []),
        ].join(' ')}
      </Text>
      <NoteField
        label={ti('inventory.opname.recount.note')}
        value={note}
        onChange={setNote}
        testID={`${testID}.note`}
      />
    </FlowScreen>
  );
}

// ── approve ────────────────────────────────────────────────────────────────────────────────────

export function ApproveStep({
  chrome,
  opname,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.opname.approve',
}: Guarded & {
  readonly chrome: ScreenChrome;
  readonly opname: OpnameRow;
  /** `checked` false: the server has still to hold it to the approver's limit. */
  readonly onDone: (checked: boolean) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useApproveOpname(opname, onDone);
  const { runner, missingAsZero, setMissingAsZero, note, setNote, limit } = form;
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  const ready = form.outlook;
  const blocked =
    form.blocked === null
      ? null
      : form.blocked === 'ownCount' || form.blocked === 'overLimit'
        ? ti(`inventory.opname.approve.${form.blocked}`)
        : ti(`inventory.opname.approve.problem.${form.blocked}`);
  const uncounted = ready?.review?.uncountedWithStock ?? 0;
  const review = ready?.review ?? null;
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.approve.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.opname.approve.submit')}
      onPrimary={form.save}
      primaryDisabled={blocked !== null || ready === null}
      primaryHint={blocked ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.body} testID={`${testID}.adjust`}>
        {ready === null
          ? ''
          : ready.adjusted === 0
            ? ti('inventory.opname.approve.adjustNone')
            : ti('inventory.opname.approve.adjust', { count: ready.adjusted })}
      </Text>
      {review === null ? null : (
        // Label and value rows, as on the PC: the Rp each side moves, and what the switch below adds.
        <View style={styles.block} testID={`${testID}.totals`}>
          <Rows>
            <AmountRow
              label={ti('inventory.opname.review.missing', { count: review.missingQty })}
              value={review.lossValue === null || review.lossValue === 0 ? '' : review.lossValue}
              testID={`${testID}.loss`}
            />
            <AmountRow
              label={ti('inventory.opname.review.found', { count: review.foundQty })}
              value={review.gainValue === null || review.gainValue === 0 ? '' : review.gainValue}
              testID={`${testID}.gain`}
            />
          </Rows>
        </View>
      )}
      {form.caution === null ? null : (
        <View style={styles.block}>
          <Banner
            variant="warning"
            message={ti(`inventory.opname.approve.${form.caution}`, {
              amount: formatMoney(limit ?? 0),
            })}
            testID={`${testID}.caution`}
          />
        </View>
      )}
      {limit === null || form.caution === 'serverJudges' ? null : (
        <Text style={styles.hint}>
          {ti('inventory.opname.approve.limit', { amount: formatMoney(limit) })}
        </Text>
      )}
      {uncounted === 0 && !missingAsZero ? null : (
        <View style={styles.block}>
          <SwitchRow
            label={ti('inventory.opname.approve.missingAsZero')}
            caption={ti('inventory.opname.approve.missingAsZeroCaption', { count: uncounted })}
            value={missingAsZero}
            onValueChange={setMissingAsZero}
            testID={`${testID}.missingAsZero`}
          />
        </View>
      )}
      <NoteField
        label={ti('inventory.opname.approve.note')}
        value={note}
        onChange={setNote}
        testID={`${testID}.note`}
      />
    </FlowScreen>
  );
}

// ── cancel ─────────────────────────────────────────────────────────────────────────────────────

export function RejectStep({
  chrome,
  opnameId,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.opname.reject',
}: Guarded & {
  readonly chrome: ScreenChrome;
  readonly opnameId: string;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { runner, note, setNote, dirty, save } = useRejectOpname(opnameId, onDone);
  const discard = useDiscardConfirm({ dirty, copy: discardCopy(), onRegisterDiscardGuard, testID });
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.opname.reject.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.opname.reject.submit')}
      primaryVariant="destructive"
      onPrimary={save}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.body}>{ti('inventory.opname.reject.message')}</Text>
      <NoteField
        label={ti('inventory.opname.reject.note')}
        value={note}
        onChange={setNote}
        testID={`${testID}.note`}
      />
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  block: { marginTop: space.xl },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  note: { marginTop: space.xl },
  body: { ...type.body, color: color.text },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  hintBelow: { ...type.bodySm, color: color.textMuted, marginTop: space.lg },
  problem: { marginBottom: space.lg },
});
