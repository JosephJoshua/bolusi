/**
 * "Utang dan bon lama" on the phone: what the store owed and was owed before Bolusi, one list per
 * kind, an entry cancelled in its own step, and the import of a sheet in steps (pick, check, enter).
 * The lists, the import and the cancel are shared with the PC (opening-kit.tsx).
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  ListRow,
  LoadingState,
  Rows,
  Text,
  TextButton,
  TextInput,
  color,
  numeric,
  space,
  type,
  useViewport,
} from '@bolusi/ui';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, useListDownload, type StepBack } from '../../screen-kit/index.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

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

/** From this font scale an entry's amount stands under its name. */
const AMOUNT_BELOW_SCALE = 1.25;

type View_ =
  | { readonly kind: 'list' }
  | { readonly kind: 'cancel'; readonly entry: OpeningEntry }
  | { readonly kind: 'import' };

export interface OpeningKitScreenProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
}

export function OpeningKitScreen({
  chrome,
  onClose,
  onRegisterStepBack,
}: OpeningKitScreenProps): React.JSX.Element {
  const state = useOpeningKit();
  const importer = useOpeningImport();
  const answer = useOpeningAnswer();
  const amountBelow = useViewport().textScale >= AMOUNT_BELOW_SCALE;
  const [view, setView] = useState<View_>({ kind: 'list' });
  const { note: notice, say: setNotice } = useDoneNote();
  const toList = useCallback(() => {
    importer.reset();
    setView({ kind: 'list' });
  }, [importer]);

  const back = useCallback((): boolean => {
    if (view.kind === 'list') return false;
    // An import half way through entering rows finishes before leaving.
    if (importer.phase === 'saving') return true;
    toList();
    return true;
  }, [view, importer.phase, toList]);
  useEffect(() => {
    onRegisterStepBack?.(back);
    return () => onRegisterStepBack?.(null);
  }, [back, onRegisterStepBack]);

  const testID = 'repair.opening';
  if (view.kind === 'cancel') {
    return (
      <CancelStep
        chrome={chrome}
        entry={view.entry}
        onDone={(saved) => {
          setNotice(saved);
          setView({ kind: 'list' });
        }}
        onBack={() => setView({ kind: 'list' })}
      />
    );
  }
  if (view.kind === 'import') {
    return (
      <ImportSteps
        chrome={chrome}
        importer={importer}
        onClose={toList}
        onAllSaved={(saved) => {
          toList();
          setNotice(saved);
        }}
      />
    );
  }
  const unstarted =
    state.status === 'ready' && state.data.length === 0 && answer.answeredBy === null;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.opening.title')}
      // While nothing is listed, what belongs here stands on the page itself.
      help={unstarted ? undefined : tn('repair.opening.help')}
      dirty={false}
      onBack={onClose}
      notice={notice}
      onClearNotice={() => setNotice(null)}
      {...(importer.canPick && answer.answeredBy === null
        ? {
            primaryLabel: tn(answer.asks ? 'repair.opening.answer.some' : 'repair.opening.import'),
            onPrimary: () => {
              setNotice(null);
              setView({ kind: 'import' });
            },
          }
        : {})}
      {...(answer.asks
        ? {
            question: tn('repair.opening.answer.ask'),
            secondary: {
              label: tn('repair.opening.answer.none'),
              onPress: () => answer.answer(true),
              testID: `${testID}.answerNone`,
            },
          }
        : {})}
      busy={answer.runner.busy}
      errorCode={state.status === 'error' ? state.code : answer.runner.errorCode}
      onClearError={answer.runner.clearError}
      testID={testID}
    >
      {state.status !== 'ready' ? (
        <LoadingState testID={`${testID}.loading`} />
      ) : unstarted ? (
        <Text style={styles.body} testID={`${testID}.none`}>
          {tn('repair.opening.help')}
        </Text>
      ) : (
        <>
          {answer.answeredBy === null ? null : (
            <View testID={`${testID}.answered`}>
              <Text style={styles.answered}>{tn('repair.opening.answer.stands')}</Text>
              <Text style={styles.answeredBy}>{answer.answeredBy}</Text>
              <TextButton
                label={tn('repair.opening.answer.change')}
                onPress={() => answer.answer(false)}
                disabled={answer.runner.busy}
                edge="start"
                testID={`${testID}.answerChange`}
              />
            </View>
          )}
          {state.data.map((section, index) => (
            <Section
              key={section.kind}
              first={index === 0 && answer.answeredBy === null}
              title={section.title}
              action={
                section.standing === null ? undefined : (
                  <Text style={styles.standing} testID={`${testID}.${section.kind}.standing`}>
                    {section.standing}
                  </Text>
                )
              }
              testID={`${testID}.${section.kind}`}
            >
              {section.entries.length === 0 ? (
                <Text style={styles.empty}>{tn('repair.opening.empty')}</Text>
              ) : (
                <View style={styles.list}>
                  <Rows>
                    {section.entries.map((entry) => (
                      <ListRow
                        key={entry.id}
                        primaryText={entry.name}
                        {...(entry.facts === '' ? {} : { secondaryText: entry.facts })}
                        // At a large font a name beside its amount breaks at every word.
                        {...(amountBelow
                          ? { below: <EntryFigure entry={entry} /> }
                          : { trailing: <EntryFigure entry={entry} /> })}
                        {...(entry.canCancel
                          ? {
                              onPress: () => {
                                setNotice(null);
                                setView({ kind: 'cancel', entry });
                              },
                            }
                          : {})}
                        testID={`${testID}.row.${entry.id}`}
                      />
                    ))}
                  </Rows>
                </View>
              )}
            </Section>
          ))}
        </>
      )}
    </FlowScreen>
  );
}

function EntryFigure({ entry }: { readonly entry: OpeningEntry }): React.JSX.Element {
  return (
    <Text style={entry.state === 'owed' ? styles.figure : styles.figureDone}>
      {openingEntryFigure(entry)}
    </Text>
  );
}

function CancelStep({
  chrome,
  entry,
  onDone,
  onBack,
}: {
  readonly chrome: ScreenChrome;
  readonly entry: OpeningEntry;
  readonly onDone: (notice: string) => void;
  readonly onBack: () => void;
}): React.JSX.Element {
  const form = useOpeningCancel(entry);
  const testID = 'repair.openingCancel';
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.opening.cancel')}
      dirty={form.reason.trim() !== ''}
      onBack={onBack}
      primaryLabel={tn('repair.opening.cancel')}
      primaryVariant="destructive"
      onPrimary={() => form.save(onDone)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        <View>
          <Text style={styles.label}>{tn(OPENING_KIND_LABEL[entry.kind])}</Text>
          <Text style={styles.name}>{entry.name}</Text>
          <Text style={styles.amount}>{formatMoney(entry.amount)}</Text>
        </View>
        <Text style={styles.body}>{tn('repair.opening.cancelBody')}</Text>
        <TextInput
          label={tn('repair.opening.cancelReason')}
          value={form.reason}
          onChangeText={form.setReason}
          maxLength={200}
          errorMessage={form.reasonError ?? undefined}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

function ImportSteps({
  chrome,
  importer,
  onClose,
  onAllSaved,
}: {
  readonly chrome: ScreenChrome;
  readonly importer: OpeningImport;
  readonly onClose: () => void;
  readonly onAllSaved: (notice: string) => void;
}): React.JSX.Element {
  const example = useListDownload(importer.example, false);
  const testID = 'repair.openingImport';
  const title = tn('repair.opening.import');
  if (importer.phase === 'pick' || importer.phase === 'reading') {
    return (
      <FlowScreen
        chrome={chrome}
        title={title}
        dirty={false}
        onBack={onClose}
        primaryLabel={tn('repair.opening.pick')}
        onPrimary={() => void importer.pick()}
        secondary={
          example === null
            ? undefined
            : {
                label: example.busy ? example.label : tn('repair.opening.example'),
                onPress: example.start,
                testID: `${testID}.example`,
              }
        }
        busy={importer.phase === 'reading'}
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        <View style={styles.groups}>
          <Text style={styles.body}>{tn('repair.opening.pickBody')}</Text>
          {importer.fileProblem === null ? null : (
            <Text style={styles.error} testID={`${testID}.problem`}>
              {importer.fileProblem}
            </Text>
          )}
        </View>
      </FlowScreen>
    );
  }
  if (importer.phase === 'done' && importer.result !== null) {
    const { saved, refused } = importer.result;
    return (
      <FlowScreen
        chrome={chrome}
        title={title}
        dirty={false}
        onBack={onClose}
        primaryLabel={t('core.action.close')}
        onPrimary={onClose}
        busy={false}
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        <View>
          <Text style={styles.headline} testID={`${testID}.saved`}>
            {tn('repair.opening.saved', { count: String(saved) })}
          </Text>
          {refused.length === 0 ? null : (
            <Section
              title={tn('repair.opening.refused', { count: String(refused.length) })}
              testID={`${testID}.refused`}
            >
              <View style={styles.list}>
                <Rows>
                  {refused.map((row) => (
                    <ListRow
                      key={row.row}
                      primaryText={tn('repair.opening.row', { row: String(row.row) })}
                      secondaryText={row.reason}
                      testID={`${testID}.refused.${String(row.row)}`}
                    />
                  ))}
                </Rows>
              </View>
            </Section>
          )}
        </View>
      </FlowScreen>
    );
  }
  const fix = importer.rows.filter((row) => row.action === 'fix');
  const exists = importer.rows.filter((row) => row.action === 'exists');
  const renamed = importer.rows.filter((row) => row.action === 'add' && row.savedAs !== null);
  const saving = importer.phase === 'saving';
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.opening.check')}
      dirty={false}
      onBack={onClose}
      primaryLabel={
        saving && importer.progress !== null
          ? tn('repair.opening.progress', {
              done: String(importer.progress.done),
              total: String(importer.progress.total),
            })
          : tn('repair.opening.run', { count: String(importer.addCount) })
      }
      onPrimary={() => void importer.run(onAllSaved)}
      primaryDisabled={importer.addCount === 0}
      busy={saving}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {importer.fileName === null ? null : <Text style={styles.file}>{importer.fileName}</Text>}
      {fix.length === 0 ? null : (
        <Section
          first
          title={tn('repair.opening.group.fix')}
          count={fix.length}
          note={tn('repair.opening.fixHint')}
        >
          <PlannedRows rows={fix} testID={`${testID}.fix`} />
        </Section>
      )}
      {renamed.length === 0 ? null : (
        <Section
          first={fix.length === 0}
          title={tn('repair.opening.group.renamed')}
          count={renamed.length}
        >
          <PlannedRows rows={renamed} testID={`${testID}.renamed`} />
        </Section>
      )}
      <Section
        first={fix.length === 0 && renamed.length === 0}
        title={tn('repair.opening.group.add')}
        count={importer.addCount}
      >
        {importer.adding.length === 0 ? (
          <Text style={styles.empty}>{tn('repair.opening.empty')}</Text>
        ) : (
          <View style={styles.list}>
            <Rows>
              {importer.adding.map((group) => (
                <ListRow
                  key={group.kind}
                  primaryText={tn(OPENING_KIND_LABEL[group.kind])}
                  secondaryText={group.facts}
                  trailing={<Text style={styles.figure}>{formatMoney(group.total)}</Text>}
                  testID={`${testID}.add.${group.kind}`}
                />
              ))}
            </Rows>
          </View>
        )}
      </Section>
      {exists.length === 0 ? null : (
        <Section title={tn('repair.opening.group.exists')} count={exists.length}>
          <PlannedRows rows={exists} testID={`${testID}.exists`} />
        </Section>
      )}
    </FlowScreen>
  );
}

function PlannedRows({
  rows,
  testID,
}: {
  readonly rows: readonly PlannedRow[];
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.list}>
      <Rows>
        {rows.map((row) => (
          <ListRow
            key={row.sheet.row}
            primaryText={`${tn('repair.opening.row', { row: String(row.sheet.row) })} · ${
              row.sheet.name === '' ? '-' : row.sheet.name
            }`}
            secondaryText={plannedNote(row) ?? undefined}
            testID={`${testID}.${String(row.sheet.row)}`}
          />
        ))}
      </Rows>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -space.lg },
  file: { ...type.bodySm, color: color.textMuted, paddingBottom: space.md },
  groups: { gap: space.lg },
  empty: { ...type.bodySm, color: color.textMuted },
  answered: { ...type.bodyBold, color: color.text },
  answeredBy: { ...type.caption, color: color.textMuted },
  // Ends on the rows' own edge: `Section` makes room there for a text button's hit area.
  standing: {
    ...type.bodySm,
    ...numeric,
    fontWeight: '600',
    color: color.text,
    marginRight: space.sm,
  },
  figure: { ...type.bodySm, ...numeric, fontWeight: '600', color: color.text },
  figureDone: { ...type.bodySm, color: color.textMuted },
  label: { ...type.caption, color: color.textMuted },
  name: { ...type.heading, color: color.text },
  amount: { ...type.title, ...numeric, color: color.text },
  body: { ...type.body, color: color.text },
  headline: { ...type.heading, color: color.text },
  error: { ...type.bodySm, color: color.danger },
});
