// The parts list's tasks on the counter PC: add or edit an item, and correct its stock. Each is a
// dialog over the list, with the same rules as the phone's screens (`useItemForm`).
import { useDoneNote } from '../../screen-kit/index.js';
import { ChipGrid, Switch, TextArea, TextField } from '@bolusi/ui-web';

import { tsales } from '../../sales/i18n.js';
import { MAX_TYPED_PRICE } from '../../sales/item-prices.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { MAX_FIELD_VALUE, type CategoryField } from '../categories.js';
import { MAX_COUNTED_QTY, MAX_TYPED_COUNT, TAG_FACET } from '../constants.js';
import { RusakCausePicker } from './RusakCausePicker.js';
import {
  openingNote,
  useCountStock,
  useMoveRusak,
  useOpeningCost,
  type RusakMove,
} from '../item-actions.js';
import { ti } from '../i18n.js';
import { useItemForm } from '../item-form.js';
import { useInventoryCatalog } from '../model-options.js';
import { productName } from '../product-options.js';
import { MAX_BARCODE, MAX_NOTE, MAX_PART_CODE, MAX_PART_NAME } from '../operations.js';
import type { ItemDetailRow, ItemFitRow, ItemRow, ReorderRow } from '../queries.js';
import { useReorderForm } from '../reorder-view.js';
import { useItemPackForm } from '../item-pack-form.js';
import { useWorkForm, type WorkTask } from '../work-take.js';
import { useConsignmentForm, type ItemConsignment } from '../consignment-form.js';
import { ModelsPicker, QtyField, ValuePicker } from './fields.js';

export function discardCopy(): DiscardCopy {
  return {
    title: ti('inventory.discard.title'),
    message: ti('inventory.discard.message'),
    confirm: ti('inventory.discard.confirm'),
    keep: ti('inventory.discard.keep'),
  };
}

export interface PartDialogProps {
  /** The item being edited; absent to add one. */
  readonly part?: ItemDetailRow | undefined;
  /** Add options to this item's product ("Tambah pilihan"). */
  readonly optionOf?: ItemDetailRow | undefined;
  /** For a new item: the category the list was showing, so it starts there. */
  readonly categoryId?: string | null | undefined;
  /** For a new item: the name searched for and not found. */
  readonly name?: string | undefined;
  /** Added while it is being received: the delivery counts it in, so its stock is not asked too. */
  readonly arriving?: boolean | undefined;
  readonly onClose: () => void;
  /** Saved; a new item opens beside the list, or joins the order it was added from. */
  readonly onDone: (itemId: string, name: string) => void;
  /** The save button's label where another step follows (Jual's price: "Lanjut"). */
  readonly saveLabel?: string | undefined;
}

/**
 * Add an item to the business's list, or edit one. "Tambah lagi" saves and keeps the category,
 * fields and phones for the next item of a run, so a shelf of parts goes in at one sitting.
 */
export function PartDialog({
  part,
  optionOf,
  categoryId,
  name,
  arriving,
  onClose,
  onDone,
  saveLabel,
}: PartDialogProps): React.JSX.Element {
  const form = useItemForm({
    part,
    optionOf,
    categoryId,
    name,
    arriving,
    pricedNext: saveLabel !== undefined,
  });
  const { optionField } = form;
  const catalog = useInventoryCatalog();
  const { draft, set, category, categories, fields, autoName, builtName, nameMissing } = form;
  const { note: savedNotice, say: setSavedNotice } = useDoneNote();
  const testId = 'inventory.desk.form';

  const save = (another: boolean): void => {
    setSavedNotice(null);
    void form.save(another).then((saved) => {
      if (saved === undefined) return;
      if (another) setSavedNotice(ti('inventory.form.savedAnother', { name: saved.name }));
      else onDone(saved.itemId, saved.name);
    });
  };

  return (
    <TaskDialog
      title={ti(
        form.optionOf !== null
          ? 'inventory.form.optionTitle'
          : form.adding
            ? 'inventory.form.addTitle'
            : 'inventory.form.editTitle',
      )}
      description={
        savedNotice === null ? (
          form.optionOf === null ? undefined : (
            productName(form.optionOf)
          )
        ) : (
          <span
            className="font-semibold text-success"
            role="status"
            data-testid={`${testId}.saved`}
          >
            {savedNotice}
          </span>
        )
      }
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      hint={form.asksName ? ti('inventory.form.nameAsk') : undefined}
      submitLabel={
        form.asksName ? ti('inventory.form.saveAnyway') : (saveLabel ?? ti('inventory.action.save'))
      }
      onSubmit={() => save(false)}
      // Added from an order's search, the one item goes back to the order: no "Tambah lagi".
      secondary={
        form.adding && form.optionOf === null && name === undefined
          ? {
              label: ti('inventory.form.addAnother'),
              onClick: () => save(true),
              testId: `${testId}.another`,
            }
          : undefined
      }
      size="md"
      testId={testId}
    >
      {categories.length === 0 || form.categoryLocked ? null : (
        <div>
          <p className="mb-1 question">{ti('inventory.form.category')}</p>
          <ChipGrid
            label={ti('inventory.form.category')}
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            isSelected={(id) => id === draft.categoryId}
            onToggle={(id) => form.pickCategory(id === draft.categoryId ? null : id)}
            testId={`${testId}.category`}
            testIdOf={(id) => `${testId}.category.${id}`}
          />
        </div>
      )}
      {(form.optionOf === null ? fields : fields.filter((f) => f.id === optionField?.id)).map(
        (field) =>
          field.id === optionField?.id ? (
            <div key={field.id}>
              <ValuePicker
                label={field.label}
                options={form.optionChoices}
                value={draft.values[field.id] ?? []}
                onChange={(values) => set({ values: { ...draft.values, [field.id]: values } })}
                multiple
                addLabel={ti('inventory.form.otherValue')}
                newLabel={ti('inventory.form.newValue')}
                testId={`${testId}.field.${field.id}`}
              />
              {form.optionOf === null ? (
                <p className="mt-1 text-small text-text-muted">
                  {ti('inventory.form.optionsHint', { label: field.label.toLocaleLowerCase('id') })}
                </p>
              ) : null}
            </div>
          ) : (
            <FieldInput
              key={field.id}
              field={field}
              values={draft.values[field.id] ?? []}
              used={form.usedValues(field.id)}
              fits={draft.fits}
              onValues={(values) => set({ values: { ...draft.values, [field.id]: values } })}
              onFits={(fits) => set({ fits })}
              testId={`${testId}.field.${field.id}`}
            />
          ),
      )}
      {category === null ? (
        <ModelsPicker
          value={draft.fits}
          onChange={(fits) => set({ fits })}
          catalog={catalog}
          testId={`${testId}.fits`}
        />
      ) : null}
      {optionField === null ? null : (
        <div data-testid={`${testId}.options`}>
          {form.options.length === 0 ? (
            <p
              className={`rounded-sm bg-surface-alt px-3 py-2 text-small ${form.tried ? 'text-danger' : 'text-text-muted'}`}
            >
              {ti('inventory.form.optionsEmpty', { label: optionField.label })}
            </p>
          ) : form.canCount ? (
            <>
              <p className="mb-1 question">{ti('inventory.form.stock')}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {form.options.map((option) => (
                  <QtyField
                    key={option.value}
                    label={option.value}
                    value={option.stock}
                    onChange={(n) => form.setOptionStock(option.value, n)}
                    max={MAX_COUNTED_QTY}
                    testId={`${testId}.option.${option.value}`}
                  />
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}
      {form.optionOf !== null ? null : autoName ? (
        <div data-testid={`${testId}.autoName`}>
          <p className="mb-1 question">{ti('inventory.form.autoName')}</p>
          <div className="flex items-center gap-3 rounded-sm bg-surface-alt px-3 py-2">
            <p
              className={
                nameMissing
                  ? 'min-w-0 flex-1 text-small text-text-muted'
                  : 'min-w-0 flex-1 text-body font-semibold text-text'
              }
              data-testid={`${testId}.autoName.text`}
            >
              {nameMissing ? ti('inventory.form.autoNameEmpty') : builtName}
            </p>
            <button
              type="button"
              onClick={form.editName}
              className="shrink-0 cursor-pointer text-small font-semibold text-primary hover:underline"
              data-testid={`${testId}.editName`}
            >
              {ti('inventory.form.editName')}
            </button>
          </div>
          {form.tried && nameMissing ? (
            <p className="mt-1 text-small text-danger">{ti('inventory.form.nameRequired')}</p>
          ) : null}
        </div>
      ) : (
        <div>
          <TextField
            label={ti(optionField === null ? 'inventory.form.name' : 'inventory.form.productName')}
            placeholder={ti('inventory.form.namePlaceholder')}
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
            maxLength={MAX_PART_NAME}
            error={form.tried && nameMissing ? ti('inventory.form.nameRequired') : undefined}
            autoFocus={!form.adding || categories.length === 0}
            data-testid={`${testId}.name`}
          />
          {!form.canAutoName ? null : (
            <button
              type="button"
              onClick={() => set({ nameAuto: true })}
              className="mt-1 cursor-pointer text-small font-semibold text-primary hover:underline"
              data-testid={`${testId}.useAutoName`}
            >
              {ti('inventory.form.useAutoName')}
            </button>
          )}
        </div>
      )}
      {form.nameNote === null ? null : (
        <p className="text-small text-warning" role="status" data-testid={`${testId}.nameUsed`}>
          {form.nameNote}
        </p>
      )}
      {form.options.length === 0 || nameMissing ? null : (
        <div data-testid={`${testId}.newItems`}>
          <p className="mb-1 question">{ti('inventory.form.optionsNames')}</p>
          <ul className="rounded-sm bg-surface-alt px-3 py-2">
            {form.options.map((option) => (
              <li key={option.value} className="text-body text-text">
                {option.name}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label={ti('inventory.form.code')}
          value={draft.code}
          onChange={(event) => set({ code: event.target.value })}
          maxLength={MAX_PART_CODE}
          data-testid={`${testId}.code`}
        />
        {/* A USB scanner types the code and presses Enter, which here only ends the field. */}
        <TextField
          label={ti('inventory.form.barcode')}
          value={draft.barcode}
          onChange={(event) => set({ barcode: event.target.value })}
          hint={form.barcodeNote ?? undefined}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          maxLength={MAX_BARCODE}
          data-testid={`${testId}.barcode`}
        />
      </div>
      <ValuePicker
        label={ti('inventory.form.tags')}
        options={form.usedValues(TAG_FACET)}
        value={draft.tags}
        onChange={(tags) => set({ tags })}
        multiple
        addLabel={ti('inventory.form.addTag')}
        newLabel={ti('inventory.form.newTag')}
        testId={`${testId}.tags`}
      />
      {form.canCount && optionField === null ? (
        <QtyField
          label={ti('inventory.form.stock')}
          value={form.stock}
          onChange={form.setStock}
          max={MAX_COUNTED_QTY}
          testId={`${testId}.stock`}
        />
      ) : null}
      {form.price === null ? null : (
        <MoneyField
          label={ti('inventory.form.price')}
          prefix={tsales('sales.amount.currency')}
          max={MAX_TYPED_PRICE}
          value={form.price.digits === '' ? null : Number(form.price.digits)}
          error={form.price.problem ?? undefined}
          onChange={(value) => form.price?.set(value === null ? '' : String(value))}
          data-testid={`${testId}.price`}
        />
      )}
    </TaskDialog>
  );
}

/** One of the category's fields: chips for a pick, a box for text, the phone picker for phones. */
function FieldInput({
  field,
  values,
  used,
  fits,
  onValues,
  onFits,
  testId,
}: {
  readonly field: CategoryField;
  readonly values: readonly string[];
  readonly used: readonly string[];
  readonly fits: readonly ItemFitRow[];
  readonly onValues: (values: readonly string[]) => void;
  readonly onFits: (fits: readonly ItemFitRow[]) => void;
  readonly testId: string;
}): React.JSX.Element {
  const catalog = useInventoryCatalog();
  switch (field.kind) {
    case 'phones':
      return (
        <ModelsPicker
          label={field.label}
          value={fits}
          onChange={onFits}
          catalog={catalog}
          testId={testId}
        />
      );
    case 'text':
      return (
        <TextField
          label={field.label}
          value={values[0] ?? ''}
          onChange={(event) =>
            onValues(event.target.value.trim() === '' ? [] : [event.target.value])
          }
          maxLength={MAX_FIELD_VALUE}
          data-testid={testId}
        />
      );
    case 'one':
    case 'many':
      return (
        <ValuePicker
          label={field.label}
          options={[...field.options, ...used]}
          value={values}
          onChange={onValues}
          multiple={field.kind === 'many'}
          addLabel={ti('inventory.form.otherValue')}
          newLabel={ti('inventory.form.newValue')}
          testId={testId}
        />
      );
  }
}

export interface CountDialogProps {
  readonly part: ItemRow;
  readonly onClose: () => void;
  readonly onDone: (matched: boolean) => void;
}

/**
 * Koreksi stok: what is on the shelf for one item. It starts at what the store has recorded, so a
 * matching count is one Enter, and the difference is said as it changes.
 */
export function CountDialog({ part, onClose, onDone }: CountDialogProps): React.JSX.Element {
  const {
    runner,
    counted,
    setCounted,
    setInvalid,
    invalid,
    note,
    setNote,
    caption,
    dirty,
    needsReason,
    reasonMissing,
    farAbove,
    save,
  } = useCountStock(part, onDone);
  return (
    <TaskDialog
      title={ti('inventory.count.title')}
      description={part.name}
      runner={runner}
      dirty={dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.count.save')}
      onSubmit={save}
      submitDisabled={counted === null}
      testId="inventory.desk.count"
    >
      <QtyField
        label={ti('inventory.count.counted')}
        value={counted}
        onChange={setCounted}
        onInvalid={setInvalid}
        max={MAX_TYPED_COUNT}
        autoFocus
        hint={farAbove ? ti('inventory.count.farAbove') : caption}
        hintTone={farAbove ? 'warning' : 'muted'}
        error={invalid ?? undefined}
        testId="inventory.desk.count.counted"
      />
      <TextArea
        label={ti(needsReason ? 'inventory.count.reason' : 'inventory.count.note')}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        error={reasonMissing ? ti('inventory.count.reasonMissing') : undefined}
        maxLength={MAX_NOTE}
        rows={2}
        data-testid="inventory.desk.count.note"
      />
    </TaskDialog>
  );
}

export interface RusakDialogProps {
  readonly part: ItemRow;
  readonly move: RusakMove;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/** Damaged parts set aside into Rusak, or (owners) back into stock, each with its reason. */
export function RusakDialog({ part, move, onClose, onDone }: RusakDialogProps): React.JSX.Element {
  const form = useMoveRusak(part, move, onDone);
  const testId = `inventory.desk.${move}`;
  return (
    <TaskDialog
      title={ti(`inventory.rusak.${move}.title`)}
      description={part.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti(`inventory.rusak.${move}.save`)}
      onSubmit={form.save}
      submitDisabled={form.problem !== null}
      hint={form.problem}
      testId={testId}
    >
      {move === 'toRusak' ? (
        <RusakCausePicker value={form.cause} onChange={form.setCause} testId={`${testId}.cause`} />
      ) : null}
      <QtyField
        label={ti('inventory.rusak.qty')}
        value={form.qty}
        onChange={form.setQty}
        min={1}
        max={form.max}
        autoFocus
        hint={form.caption}
        testId={`${testId}.qty`}
      />
      <TextArea
        label={ti('inventory.rusak.reason')}
        value={form.note}
        onChange={(event) => form.setNote(event.target.value)}
        maxLength={MAX_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

/** "Ambil untuk kerja", or putting back what was not used. */
export function WorkDialog({
  part,
  task,
  onClose,
  onDone,
}: {
  readonly part: ItemRow;
  readonly task: WorkTask;
  readonly onClose: () => void;
  readonly onDone: (said: string) => void;
}): React.JSX.Element {
  const form = useWorkForm(part, task, onDone);
  const testId = 'inventory.desk.work';
  return (
    <TaskDialog
      title={form.title}
      description={part.name}
      runner={form.runner}
      dirty={false}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={form.action}
      onSubmit={form.save}
      size="sm"
      testId={testId}
    >
      <QtyField
        label={ti('inventory.use.qty')}
        value={form.qty}
        onChange={form.setQty}
        min={1}
        max={form.max}
        autoFocus
        hint={form.caption}
        testId={`${testId}.qty`}
      />
      <p className="text-small text-text-muted">{form.message}</p>
    </TaskDialog>
  );
}

/** Changing a part's "Pesan saat sisa" in this store, never again, or back to Bolusi's number. */
export function ReorderDialog({
  part,
  row,
  onClose,
  onDone,
}: {
  readonly part: ItemRow;
  readonly row: ReorderRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useReorderForm(part.id, row, onDone);
  const testId = 'inventory.desk.reorder';
  return (
    <TaskDialog
      title={ti('inventory.reorder.label')}
      description={part.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.reorder.save')}
      onSubmit={form.save}
      size="sm"
      secondary={
        form.offersWorked
          ? {
              label: ti('inventory.reorder.useWorked', { count: form.worked }),
              onClick: form.useWorked,
              testId: `${testId}.worked`,
            }
          : undefined
      }
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        {form.never ? null : (
          <TextField
            label={ti('inventory.reorder.field')}
            hint={ti('inventory.reorder.hint')}
            value={form.text}
            onChange={(event) => form.setText(event.target.value)}
            inputMode="numeric"
            autoFocus
            error={form.error}
            data-testid={`${testId}.value`}
          />
        )}
        <Switch
          label={ti('inventory.reorder.never')}
          caption={ti('inventory.reorder.neverCaption')}
          checked={form.never}
          onChange={form.setNever}
          testId={`${testId}.never`}
        />
        {form.never ? null : (
          <div role="group" aria-label={ti('inventory.reorder.sourceField')}>
            <p className="mb-1 question">{ti('inventory.reorder.sourceField')}</p>
            <PickList
              options={form.sourceOptions}
              value={form.source}
              onChange={form.setSource}
              label={ti('inventory.reorder.sourceField')}
              searchHint={ti('inventory.reorder.sourceSearch')}
              testId={`${testId}.source`}
            />
          </div>
        )}
        {form.arrival === null ? null : (
          <TextField
            label={form.arrival.label}
            hint={form.arrival.hint}
            value={form.arrival.text}
            onChange={(event) => form.arrival?.setText(event.target.value)}
            inputMode="numeric"
            suffix={ti('inventory.reorder.daysUnit')}
            error={form.arrival.error}
            data-testid={`${testId}.arrival`}
          />
        )}
        {form.orderEvery === null ? null : (
          <TextField
            label={ti('inventory.reorder.everyField')}
            hint={ti('inventory.reorder.everyHint')}
            value={form.orderEvery.text}
            onChange={(event) => form.orderEvery?.setText(event.target.value)}
            inputMode="numeric"
            suffix={ti('inventory.reorder.daysUnit')}
            error={form.orderEvery.error}
            data-testid={`${testId}.every`}
          />
        )}
      </div>
    </TaskDialog>
  );
}

/** A part's "Satuan beli": the pack the supplier sells it in, or none. */
export function ItemPackDialog({
  part,
  onClose,
  onDone,
}: {
  readonly part: Pick<ItemRow, 'id' | 'name' | 'pack'>;
  readonly onClose: () => void;
  readonly onDone: (removed: boolean) => void;
}): React.JSX.Element {
  const form = useItemPackForm(part.id, part.pack, onDone);
  const testId = 'inventory.desk.pack';
  return (
    <TaskDialog
      title={ti('inventory.pack.label')}
      description={part.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.pack.save')}
      onSubmit={form.save}
      size="sm"
      remove={
        form.canRemove
          ? { label: ti('inventory.pack.remove'), onClick: form.remove, testId: `${testId}.remove` }
          : undefined
      }
      testId={testId}
    >
      <TextField
        label={ti('inventory.pack.name')}
        value={form.name}
        onChange={(event) => form.setName(event.target.value)}
        error={form.nameError}
        data-testid={`${testId}.name`}
      />
      <TextField
        label={ti('inventory.pack.size')}
        hint={form.preview}
        value={form.size}
        onChange={(event) => form.setSize(event.target.value)}
        inputMode="numeric"
        autoFocus
        error={form.sizeError}
        data-testid={`${testId}.size`}
      />
    </TaskDialog>
  );
}

/** Modal awal: what the part's counted stock cost a piece, or a mistyped one corrected. */
export function OpeningCostDialog({
  part,
  saved,
  onClose,
  onDone,
}: {
  readonly part: Pick<ItemRow, 'id' | 'name'>;
  /** The one typed before, to correct; null for the first. */
  readonly saved: number | null;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useOpeningCost(part.id, saved, onDone);
  const testId = 'inventory.desk.opening';
  return (
    <TaskDialog
      title={ti('inventory.opening.title')}
      description={part.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opening.save')}
      onSubmit={form.save}
      size="sm"
      testId={testId}
    >
      <TextField
        label={ti('inventory.opening.field')}
        hint={openingNote(saved)}
        prefix={ti('inventory.cost.currency')}
        inputClassName="tabular text-right"
        value={form.text}
        onChange={(event) => form.setText(event.target.value)}
        inputMode="numeric"
        autoFocus
        error={form.missing ? ti('inventory.opening.empty') : undefined}
        data-testid={`${testId}.amount`}
      />
    </TaskDialog>
  );
}

/** An item's Titip jual: the supplier whose goods it is and the "harga setor" a piece. */
export function ConsignmentDialog({
  part,
  consignment,
  onClose,
  onDone,
}: {
  readonly part: Pick<ItemRow, 'id' | 'name' | 'consignedBy' | 'onHand' | 'rusak' | 'service'>;
  readonly consignment: ItemConsignment;
  readonly onClose: () => void;
  readonly onDone: (removed: boolean) => void;
}): React.JSX.Element {
  const form = useConsignmentForm(part, consignment.payout, onDone);
  const testId = 'inventory.desk.consignment';
  const payout = (
    <TextField
      label={ti('inventory.consignment.payout')}
      prefix={ti('inventory.cost.currency')}
      inputClassName="tabular text-right"
      value={form.payout}
      onChange={(event) => form.setPayout(event.target.value)}
      inputMode="numeric"
      error={form.payoutError}
      data-testid={`${testId}.payout`}
    />
  );
  return (
    <TaskDialog
      title={ti('inventory.consignment.label')}
      description={part.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.consignment.save')}
      onSubmit={form.save}
      submitDisabled={!form.canSave}
      size="sm"
      remove={
        form.canRemove
          ? {
              label: ti('inventory.consignment.remove'),
              onClick: form.remove,
              testId: `${testId}.remove`,
            }
          : undefined
      }
      testId={testId}
    >
      {!form.canSave ? (
        <p className="text-body text-text" data-testid={`${testId}.held`}>
          {form.held}
        </p>
      ) : form.supplierFixed ? (
        <>
          {payout}
          <div data-testid={`${testId}.supplierFact`}>
            <p className="text-small text-text-muted">{ti('inventory.consignment.supplier')}</p>
            <p className="text-body text-text">
              {consignment.supplierName ?? ti('inventory.consignment.label')}
            </p>
            <p className="text-small text-text-muted" data-testid={`${testId}.held`}>
              {form.held}
            </p>
          </div>
        </>
      ) : (
        <>
          {/* The price leads so a long supplier list never pushes it out of a short window. */}
          {payout}
          <div className="flex flex-col gap-1">
            <p className="text-small font-medium text-text">
              {ti('inventory.consignment.supplier')}
            </p>
            {consignment.suppliers.length === 0 ? (
              <p className="text-small text-text-muted" data-testid={`${testId}.noSuppliers`}>
                {ti('inventory.consignment.noSuppliers')}
              </p>
            ) : (
              <PickList
                options={consignment.suppliers.map((row) => ({ id: row.id, title: row.name }))}
                value={form.supplierId}
                onChange={form.setSupplierId}
                label={ti('inventory.consignment.supplier')}
                searchHint={ti('inventory.consignment.searchSupplier')}
                testId={`${testId}.supplier`}
              />
            )}
            {form.supplierError === undefined ? null : (
              <p className="text-small text-danger" data-testid={`${testId}.supplierError`}>
                {form.supplierError}
              </p>
            )}
          </div>
        </>
      )}
    </TaskDialog>
  );
}
