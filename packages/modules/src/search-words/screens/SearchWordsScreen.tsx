/**
 * SearchWordsScreen — Kata pencarian on the phone: the main owner's own words that count as the same
 * when searching, one group per field, a field to try a word (what else it finds) that also finds a
 * group among many. The rules and the save are the shared form's (`../form.tsx`), as on the PC.
 * Leaving with unsaved changes asks first.
 */
import type { SynonymGroups } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import {
  color,
  EmptyState,
  radius,
  SearchField,
  space,
  Text,
  TextButton,
  TextInput,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import type { DiscardGuard, SearchWordsPort } from '../../screen-kit/index.js';
import { wordsProblemText } from '../copy.js';
import { useSavedSearchWords, useSearchWordsEditor, type SearchWordsEditor } from '../form.js';

export interface SearchWordsScreenProps {
  readonly port: SearchWordsPort;
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function SearchWordsScreen({
  port,
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID = 'searchWords',
}: SearchWordsScreenProps): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const saved = useSavedSearchWords(port, reload);
  return (
    <QueryView
      query={saved}
      onBack={onClose}
      onRetry={() => setReload((n) => n + 1)}
      testID={testID}
    >
      {(groups) => (
        <WordsForm
          port={port}
          saved={groups}
          chrome={chrome}
          onClose={onClose}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
          testID={testID}
        />
      )}
    </QueryView>
  );
}

function WordsForm({
  port,
  saved,
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID,
}: Omit<SearchWordsScreenProps, 'testID'> & {
  readonly saved: SynonymGroups;
  readonly testID: string;
}): React.JSX.Element {
  const { note, say } = useDoneNote();
  const editor = useSearchWordsEditor(port, saved, () => say(t('platform.searchWords.saved')));
  const { runner, dirty } = editor;
  const { requestLeave, overlay } = useDiscardConfirm({
    dirty,
    copy: {
      title: t('platform.searchWords.discardTitle'),
      message: t('platform.searchWords.discardMessage'),
      confirm: t('platform.searchWords.discard'),
      keep: t('platform.searchWords.keepEditing'),
    },
    onRegisterDiscardGuard,
    testID,
  });

  return (
    <FlowScreen
      chrome={chrome}
      title={t('platform.searchWords.title')}
      onBack={() => requestLeave(onClose)}
      primaryLabel={t('core.action.save')}
      onPrimary={editor.save}
      primaryDisabled={!dirty || editor.toFix > 0}
      primaryHint={
        editor.toFix > 0 ? t('platform.searchWords.toFix', { count: editor.toFix }) : undefined
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      notice={note}
      onClearNotice={() => say(null)}
      help={t('platform.searchWords.help')}
      overlay={overlay}
      testID={testID}
    >
      <Text style={styles.muted}>{t('platform.searchWords.lead')}</Text>
      <View style={styles.gap}>
        <SearchField
          value={editor.term}
          onChangeText={editor.setTerm}
          placeholder={t('platform.searchWords.tryHint')}
          accessibilityLabel={t('platform.searchWords.try')}
          clearLabel={t('core.action.clearSearch')}
          testID={`${testID}.try`}
        />
        <Found editor={editor} testID={testID} />
      </View>
      {editor.problems?.tooManyGroups === true ? (
        <Text style={[styles.danger, styles.gap]}>
          {t('platform.searchWords.problem.tooManyGroups')}
        </Text>
      ) : null}
      <Section
        title={groupsTitle(editor)}
        action={
          <TextButton
            label={t('platform.searchWords.add')}
            icon="add"
            onPress={editor.add}
            testID={`${testID}.add`}
          />
        }
        testID={`${testID}.groups`}
      >
        <Rows editor={editor} testID={testID} />
      </Section>
    </FlowScreen>
  );
}

function Found({
  editor,
  testID,
}: {
  readonly editor: SearchWordsEditor;
  readonly testID: string;
}): React.JSX.Element | null {
  const term = editor.term.trim();
  if (term === '') return null;
  const { builtIn, own } = editor.found;
  return (
    <View style={styles.found} accessibilityLiveRegion="polite" testID={`${testID}.found`}>
      {builtIn.length === 0 && own.length === 0 ? (
        <Text style={styles.body}>{t('platform.searchWords.nothingElse', { term })}</Text>
      ) : (
        <>
          <Text style={styles.foundLead}>{t('platform.searchWords.foundLead', { term })}</Text>
          {builtIn.length === 0 ? null : (
            <Text style={styles.body}>
              {t('platform.searchWords.alsoBuiltIn', { words: builtIn.join(', ') })}
            </Text>
          )}
          {own.length === 0 ? null : (
            <Text style={styles.body}>
              {t('platform.searchWords.alsoOwn', { words: own.join(', ') })}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

function Rows({
  editor,
  testID,
}: {
  readonly editor: SearchWordsEditor;
  readonly testID: string;
}): React.JSX.Element {
  if (editor.total === 0) {
    return (
      <EmptyState
        title={t('platform.searchWords.empty')}
        hint={t('platform.searchWords.emptyHint')}
        testID={`${testID}.empty`}
      />
    );
  }
  if (editor.rows.length === 0) {
    return (
      <EmptyState
        title={t('platform.searchWords.noMatch', { term: editor.term.trim() })}
        testID={`${testID}.noMatch`}
      />
    );
  }
  return (
    <View style={styles.rows}>
      {editor.rows.map((row) => {
        const problem = editor.problems?.rows.get(row.key);
        return (
          <View key={row.key} style={styles.row}>
            <TextInput
              label={t('platform.searchWords.field', { n: editor.numberOf(row.key) })}
              labelAction={
                <TextButton
                  label={t('platform.searchWords.removeShort')}
                  icon="remove"
                  tone="danger"
                  edge="end"
                  accessibilityLabel={`${t('platform.searchWords.remove')} ${String(editor.numberOf(row.key))}`}
                  onPress={() => editor.remove(row.key)}
                  testID={`${testID}.row.${row.key}.remove`}
                />
              }
              value={row.text}
              onChangeText={(text) => editor.change(row.key, text)}
              placeholder={t('platform.searchWords.placeholder')}
              errorMessage={problem === undefined ? undefined : wordsProblemText(problem)}
              autoFocus={editor.focusKey === row.key}
              autoCapitalize="none"
              multiline="fit"
              testID={`${testID}.row.${row.key}`}
            />
          </View>
        );
      })}
    </View>
  );
}

/** The list's title: what it holds, and how many a search shows of them. */
function groupsTitle(editor: SearchWordsEditor): string {
  if (editor.total === 0) return t('platform.searchWords.groups');
  return editor.rows.length === editor.total
    ? t('platform.searchWords.count', { count: editor.total })
    : t('platform.searchWords.countOf', { shown: editor.rows.length, count: editor.total });
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted },
  body: { ...type.bodySm, color: color.text },
  foundLead: { ...type.caption, color: color.textMuted },
  danger: { ...type.bodySm, color: color.danger },
  gap: { marginTop: space.md, gap: space.sm },
  found: {
    gap: space.xs,
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  rows: { gap: space.md },
  row: { gap: space.xs },
});
