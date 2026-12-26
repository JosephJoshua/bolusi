/**
 * EverywhereSearch — one search over every place this person may open: servisan, customers, sales,
 * items, orders and suppliers, grouped by where they live. A hit opens its record there.
 */
import { t } from '@bolusi/i18n';
import { ListRow, Rows, SearchField, Text, color, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useEverywhereSearch, type SearchHit, type SearchSource } from '../everywhere.js';
import { FlowScreen, Section, type ScreenChrome } from './views.js';

export function EverywhereSearch({
  chrome,
  sources,
  onOpen,
  onBack,
  words,
  initialText = '',
  onText,
  testID = 'everywhere',
}: {
  readonly chrome: ScreenChrome;
  readonly sources: readonly SearchSource[];
  readonly onOpen: (hit: SearchHit) => void;
  readonly onBack: () => void;
  /** Other words for a search that picks a record instead of opening it (a card in the chat). */
  readonly words?:
    { readonly title: string; readonly placeholder: string; readonly hint: string } | undefined;
  /** What was searched last: the search opens on it. */
  readonly initialText?: string | undefined;
  readonly onText?: ((text: string) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const [text, setText] = useState(initialText);
  const found = useEverywhereSearch(sources, text);
  return (
    <FlowScreen
      chrome={chrome}
      title={words?.title ?? t('core.everywhere.title')}
      dirty={false}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <SearchField
        value={text}
        onChangeText={(next) => {
          setText(next);
          onText?.(next);
        }}
        placeholder={words?.placeholder ?? t('core.everywhere.placeholder')}
        accessibilityLabel={words?.title ?? t('core.everywhere.title')}
        clearLabel={t('core.action.clearSearch')}
        // Back on what was found, no keyboard covers it.
        autoFocus={initialText === ''}
        testID={`${testID}.field`}
      />
      {found.status === 'idle' ? (
        <Text style={styles.muted}>{words?.hint ?? t('core.everywhere.hint')}</Text>
      ) : found.status === 'searching' ? (
        <View style={styles.wait}>
          <ActivityIndicator color={color.primary} />
        </View>
      ) : found.groups.length === 0 ? (
        <Text style={styles.muted} testID={`${testID}.none`}>
          {t('core.everywhere.none', { text: text.trim() })}
        </Text>
      ) : (
        found.groups.map((group) => (
          <Section key={group.key} title={group.title} testID={`${testID}.group.${group.key}`}>
            <Rows style={styles.list}>
              {group.hits.map((hit) => (
                <ListRow
                  key={`${hit.kind}:${hit.id}`}
                  primaryText={hit.title}
                  emphasis
                  secondaryText={hit.detail ?? undefined}
                  onPress={() => onOpen(hit)}
                  testID={`${testID}.hit.${hit.id}`}
                />
              ))}
            </Rows>
          </Section>
        ))
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.body, color: color.textMuted, marginTop: space.lg },
  // The rows run to the screen's edges, their text on the heading's edge, as a list does.
  list: { marginHorizontal: -space.lg },
  wait: { marginTop: space.xl, alignItems: 'center' },
});
