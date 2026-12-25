/**
 * "Impor dari Olsera" on the phone: pick the Excel file Olsera exported, see what it brings before
 * anything is saved (new items, stock for this store, what is skipped and what needs a look), say
 * where each Olsera category goes, then import. The reading, the plan and the saving are the shared
 * hook's; this screen only draws them, like the PC page.
 */
import { formatMoney, formatNumber, joinFactsWhole, keepCodeWhole, t } from '@bolusi/i18n';
import {
  Banner,
  Chip,
  ChoiceChips,
  ConfirmSheet,
  OutcomeState,
  SegmentedControl,
  Text,
  TextButton,
  Rows,
  ValueText,
  color,
  numeric,
  space,
  type,
} from '@bolusi/ui';
import { memo, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { tableView, viewRows } from '../../screen-kit/table-view.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { useOlseraImport, type ImportView, type OlseraImport } from '../olsera-import.js';
import { choiceKey, type CategoryChoice, type PlanLine, type PlanUnit } from '../olsera-plan.js';
import { useInventoryRuntime } from '../runtime.js';

const VIEWS: readonly ImportView[] = ['add', 'here', 'skip', 'noted'];
/** Rows drawn at a time; more come with "Tampilkan lagi". */
const PAGE = 50;

export interface OlseraImportStepProps {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

export function OlseraImportStep({
  chrome,
  onBack,
  testID = 'inventory.olsera',
}: OlseraImportStepProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const flow = useOlseraImport();
  const [asking, setAsking] = useState(false);
  const [settingCategories, setSettingCategories] = useState(false);

  const saving = flow.phase === 'saving';
  // A file read and looked through is work; leaving while it saves would hide what was refused.
  const discard = useDiscardConfirm({
    dirty: flow.phase === 'preview' || saving,
    copy: {
      ...entryDiscardCopy(),
      ...(saving ? { message: ti('inventory.olsera.leaveSaving') } : {}),
    },
    testID,
  });

  const pick = async (): Promise<void> => {
    const file = await runtime.pickSpreadsheet?.();
    if (file !== null && file !== undefined) await flow.read(file);
  };

  const shared = {
    chrome,
    title: ti('inventory.olsera.title'),
    busy: false,
    errorCode: null,
    onClearError: () => undefined,
    testID,
  } as const;

  switch (flow.phase) {
    case 'pick':
    case 'reading':
      return (
        <FlowScreen
          {...shared}
          dirty={false}
          onBack={onBack}
          primaryLabel={ti('inventory.olsera.pick.action')}
          onPrimary={() => void pick()}
          busy={flow.phase === 'reading'}
          scrollKey="pick"
        >
          <View style={styles.pick} testID={`${testID}.pick`}>
            {flow.fileProblem === null ? null : (
              <Banner variant="danger" message={flow.fileProblem} testID={`${testID}.problem`} />
            )}
            <Text style={styles.lead}>{ti('inventory.olsera.pick.hint')}</Text>
            <Text style={styles.muted}>{ti('inventory.olsera.pick.store')}</Text>
            {flow.phase === 'reading' ? (
              <Text style={styles.muted}>{ti('inventory.olsera.reading')}</Text>
            ) : null}
          </View>
        </FlowScreen>
      );
    case 'done':
      return (
        <FlowScreen
          {...shared}
          dirty={false}
          onBack={onBack}
          primaryLabel={ti('inventory.olsera.result.done')}
          onPrimary={onBack}
          secondary={{
            label: ti('inventory.olsera.result.again'),
            onPress: flow.reset,
            testID: `${testID}.again`,
          }}
          scrollKey="done"
        >
          <Done flow={flow} testID={testID} />
        </FlowScreen>
      );
    case 'preview':
    case 'saving': {
      if (settingCategories && !saving) {
        // Each Olsera category's place in Barang, a step of its own so the preview keeps its room.
        const close = () => setSettingCategories(false);
        return (
          <FlowScreen
            key="categories"
            {...shared}
            title={ti('inventory.olsera.categories.title')}
            dirty={false}
            over
            onBack={close}
            primaryLabel={ti('inventory.olsera.result.done')}
            onPrimary={close}
            scrollKey="categories"
            testID={`${testID}.categoriesStep`}
          >
            <View style={styles.choices}>
              {flow.plan!.categories.map((source, i) => (
                <CategoryChoiceRow
                  key={source.name ?? '\u0000'}
                  name={source.name}
                  products={source.products}
                  choice={source.choice}
                  flow={flow}
                  testID={`${testID}.category.${String(i)}`}
                />
              ))}
            </View>
          </FlowScreen>
        );
      }
      const progress = flow.progress;
      return (
        <FlowScreen
          key="preview"
          {...shared}
          dirty="asks"
          onBack={() => discard.requestLeave(onBack)}
          primaryLabel={
            saving && progress !== null
              ? ti('inventory.olsera.saving', {
                  done: formatNumber(progress.done),
                  total: formatNumber(progress.total),
                })
              : ti('inventory.olsera.action', { count: formatNumber(flow.importing) })
          }
          onPrimary={() => setAsking(true)}
          primaryDisabled={flow.importing === 0}
          primaryHint={ti('inventory.olsera.nothing')}
          busy={saving}
          scrollKey="preview"
          overlay={
            discard.overlay ??
            (asking ? (
              <ConfirmSheet
                title={ti('inventory.olsera.confirm.title', {
                  count: formatNumber(flow.importing),
                })}
                message={flow.consequences}
                confirmLabel={ti('inventory.olsera.confirm.action')}
                tone="primary"
                onConfirm={() => {
                  setAsking(false);
                  void flow.run();
                }}
                cancelLabel={t('core.action.back')}
                onCancel={() => setAsking(false)}
                testID={`${testID}.confirm`}
              />
            ) : undefined)
          }
        >
          <Preview
            flow={flow}
            onPickOther={() => void pick()}
            onSetCategories={() => setSettingCategories(true)}
            testID={testID}
          />
        </FlowScreen>
      );
    }
  }
}

function Done({
  flow,
  testID,
}: {
  readonly flow: OlseraImport;
  readonly testID: string;
}): React.JSX.Element {
  const result = flow.result!;
  return (
    <View testID={`${testID}.done`}>
      {/* The shared outcome, as after a payment: what happened, then what it means. */}
      <OutcomeState
        tone={result.refused.length === 0 ? 'success' : 'warning'}
        icon={result.refused.length === 0 ? 'success' : 'warning'}
        title={ti('inventory.olsera.result.saved', { count: formatNumber(result.saved) })}
        message={
          result.refused.length === 0 && flow.afterImport !== '' ? flow.afterImport : undefined
        }
        testID={`${testID}.outcome`}
      />
      {result.refused.length === 0 ? null : (
        <View style={styles.refused} testID={`${testID}.refused`}>
          <Text style={styles.lead}>
            {ti('inventory.olsera.result.refused', { count: formatNumber(result.refused.length) })}
          </Text>
          {result.refused.map((r, i) => (
            <Text key={`${r.name}:${String(i)}`} style={styles.body}>
              <Text style={styles.strong}>{r.name}</Text>
              <Text style={styles.muted}>: {r.reason}</Text>
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

interface Row {
  readonly key: string;
  readonly line: PlanLine;
  readonly unit: PlanUnit;
}

function Preview({
  flow,
  onPickOther,
  onSetCategories,
  testID,
}: {
  readonly flow: OlseraImport;
  readonly onPickOther: () => void;
  readonly onSetCategories: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const plan = flow.plan!;
  const saving = flow.phase === 'saving';
  const [text, setText] = useState('');
  const synonyms = useShopSynonyms();
  const [shownCount, setShownCount] = useState({ key: '', count: PAGE });
  const pageKey = `${flow.view}:${text}`;
  const limit = shownCount.key === pageKey ? shownCount.count : PAGE;
  // The same search as every list (typo-tolerant, the shop's words), over the file in memory.
  const page = useMemo(() => {
    const all = flow.shown.flatMap((line) =>
      line.units.map((unit, i): Row => ({ key: `${line.key}:${String(i)}`, line, unit })),
    );
    return viewRows(
      all,
      tableView<null, 'name'>(null, { text, pageSize: limit }),
      {
        id: (row) => row.key,
        document: (row) => ({
          text: [row.unit.name],
          codes: [row.unit.code, row.unit.barcode].filter((c): c is string => c !== null),
        }),
        value: (row) => row.unit.name,
      },
      synonyms,
    );
  }, [flow.shown, text, limit, synonyms]);
  const targetName = useMemo(() => {
    const names = new Map<string, string>();
    for (const c of flow.categories) names.set(c.id, c.name);
    for (const s of plan.categories) {
      if (s.choice.kind === 'new') names.set(choiceKey(s.choice)!, s.choice.name);
    }
    return (target: string | null): string =>
      target === null ? ti('inventory.list.noCategory') : (names.get(target) ?? '');
  }, [flow.categories, plan.categories]);
  const counts: Record<ImportView, number> = plan.counts;

  return (
    <View testID={`${testID}.preview`}>
      <View style={styles.line}>
        <ValueText lines={1} style={[styles.body, styles.grow]} testID={`${testID}.fileName`}>
          {flow.fileName ?? ''}
        </ValueText>
        <TextButton
          label={ti('inventory.olsera.pick.other')}
          icon="attachment"
          edge="end"
          disabled={saving}
          onPress={onPickOther}
          testID={`${testID}.other`}
        />
      </View>
      <View style={styles.categories} testID={`${testID}.categories`}>
        <Text style={styles.body}>
          <Text style={styles.strong}>{ti('inventory.olsera.categories.title')}: </Text>
          <Text testID={`${testID}.categories.summary`}>{flow.categorySummary}</Text>
        </Text>
        <TextButton
          label={ti('inventory.olsera.categories.edit')}
          icon="edit"
          edge="start"
          disabled={saving}
          onPress={onSetCategories}
          testID={`${testID}.categories.edit`}
        />
      </View>
      <Section title={ti('inventory.olsera.preview')} testID={`${testID}.list`}>
        <SegmentedControl
          options={VIEWS.map((value) => ({
            value,
            label: ti(`inventory.olsera.view.${value}`),
            count: counts[value],
          }))}
          value={flow.view}
          onChange={flow.setView}
          size="compact"
          layout="scroll"
          testID={`${testID}.view`}
        />
        <ListSearchBar
          value={text}
          onChangeText={setText}
          placeholder={ti('inventory.list.searchShort')}
          clearLabel={ti('inventory.list.clearSearch')}
          actions={[]}
          // The file being read is the owner's own; there is nothing here to download.
          download={null}
          narrowed={text.trim() !== ''}
          testID={`${testID}.search`}
        />
        {page.total === 0 ? (
          <Text style={[styles.muted, styles.empty]}>{ti('inventory.olsera.empty')}</Text>
        ) : (
          <Rows>
            {page.rows.map((row) => (
              <UnitRow
                key={row.key}
                row={row}
                view={flow.view}
                costs={flow.abilities.cost}
                category={targetName(row.line.target)}
                testID={`${testID}.row.${row.key}`}
              />
            ))}
          </Rows>
        )}
        {page.total > limit ? (
          <TextButton
            label={ti('inventory.olsera.more', {
              count: formatNumber(Math.min(PAGE, page.total - limit)),
            })}
            onPress={() => setShownCount({ key: pageKey, count: limit + PAGE })}
            testID={`${testID}.more`}
          />
        ) : null}
      </Section>
    </View>
  );
}

/** One Olsera category and where its products go: a new category, one of Barang's, or none. */
function CategoryChoiceRow({
  name,
  products,
  choice,
  flow,
  testID,
}: {
  readonly name: string | null;
  readonly products: number;
  readonly choice: CategoryChoice;
  readonly flow: OlseraImport;
  readonly testID: string;
}): React.JSX.Element {
  const options: {
    readonly key: string;
    readonly label: string;
    readonly choice: CategoryChoice;
  }[] = [
    ...(name === null
      ? []
      : [
          {
            key: 'new',
            label: ti('inventory.olsera.categories.new', { name }),
            choice: { kind: 'new', name } as const,
          },
        ]),
    ...flow.categories.map((c) => ({
      key: `id:${c.id}`,
      label: c.name,
      choice: { kind: 'existing', categoryId: c.id } as const,
    })),
    { key: 'none', label: ti('inventory.olsera.categories.none'), choice: { kind: 'none' } },
  ];
  const picked =
    choice.kind === 'existing' ? `id:${choice.categoryId}` : choice.kind === 'new' ? 'new' : 'none';
  const pickedLabel = options.find((option) => option.key === picked)?.label;
  return (
    <View style={styles.choice}>
      <ChoiceChips
        label={`${name ?? ti('inventory.list.noCategory')} · ${ti(
          'inventory.olsera.categories.products',
          { count: formatNumber(products) },
        )}`}
        options={options.map((option) => option.label)}
        value={pickedLabel === undefined ? [] : [pickedLabel]}
        onChange={(next) => {
          // Tapping the picked one again clears it: its products then go in no category.
          const option = options.find((o) => o.label === next[0]);
          flow.choose(name, option === undefined ? { kind: 'none' } : option.choice);
        }}
        testID={testID}
      />
    </View>
  );
}

const money = (amount: number | null): string | null =>
  amount === null ? null : formatMoney(amount);

/** One item the file brings: its name and codes, then stock, cost and price, then any notes. */
const UnitRow = memo(function UnitRow({
  row,
  view,
  costs,
  category,
  testID,
}: {
  readonly row: Row;
  readonly view: ImportView;
  readonly costs: boolean;
  readonly category: string;
  readonly testID: string;
}): React.JSX.Element {
  const { unit, line } = row;
  const codes = [
    unit.code,
    unit.barcode,
    `${ti('inventory.olsera.col.row')} ${formatNumber(unit.row)}`,
  ].filter((s): s is string => s !== null);
  const price = unit.listPrice ?? unit.storePrice ?? (line.asOptions ? line.productPrice : null);
  const facts = [
    unit.action === 'skip'
      ? null
      : `${ti('inventory.olsera.col.stock')} ${formatNumber(unit.counted)}`,
    costs && unit.unitCost !== null
      ? `${ti('inventory.olsera.col.cost')} ${money(unit.unitCost)!}`
      : null,
    price === null
      ? null
      : `${unit.storePrice === null ? ti('inventory.olsera.col.price') : ti('inventory.olsera.note.storePrice')} ${money(price)!}`,
  ]
    .filter((s): s is string => s !== null)
    .join(' · ');
  const notes = unit.notes.map((note) => ti(`inventory.olsera.note.${note}`));
  if (unit.action === 'skip' && unit.itemId !== null && view === 'skip') {
    notes.unshift(ti('inventory.olsera.note.stockedHere'));
  }
  return (
    <View style={styles.row} testID={testID}>
      <ValueText lines={3} style={styles.strong}>
        {unit.name}
      </ValueText>
      <Text style={styles.small}>{joinFactsWhole([category, ...codes.map(keepCodeWhole)])}</Text>
      {facts === '' ? null : <Text style={[styles.body, styles.facts]}>{facts}</Text>}
      {notes.length === 0 ? null : (
        <View style={styles.notes}>
          {notes.map((note) => (
            <Chip key={note} icon="info" label={note} tone="neutral" />
          ))}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  pick: { gap: space.md },
  lead: { ...type.bodyBold, color: color.text },
  body: { ...type.body, color: color.text },
  strong: { ...type.bodyBold, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  small: { ...type.bodySm, color: color.textMuted, ...numeric },
  refused: { gap: space.xs, marginTop: space.xl },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flex: 1 },
  categories: { alignItems: 'flex-start' },
  choices: { gap: space.xl },
  choice: { gap: space.xs },
  empty: { paddingVertical: space.lg, textAlign: 'center' },
  row: {
    gap: space.xs,
    paddingVertical: space.md,
  },
  facts: { ...numeric },
  notes: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
});
