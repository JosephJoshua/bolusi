/**
 * PickPartStep — find a part on the business's list (by name, code or scan) to add to an order or a
 * transfer. A part already picked says so, so a second tap reads as "one more".
 */
import { t } from '@bolusi/i18n';
import {
  Rows,
  SearchField,
  bleedMargins,
  color,
  space,
  type,
  Text,
  TextButton,
  useBleed,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useSettledValue } from '../../screen-kit/index.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import type { ItemRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { PICK_LIMIT } from '../take-part.js';

import { PartChoice } from './PartChoice.js';

export interface PickPartStepProps {
  readonly chrome: ScreenChrome;
  /** Parts already picked, marked so a second tap reads as "one more". */
  readonly picked: ReadonlySet<string>;
  /** The step's title ("Pilih barang"). */
  readonly title: string;
  /** What the search opens on, such as a supplier's own words for the part. */
  readonly start?: string | undefined;
  readonly onPick: (item: ItemRow) => void;
  readonly onCancel: () => void;
  /** Also shows the pieces kept in Rusak, for steps that can take them (a supplier return). */
  readonly withRusak?: boolean | undefined;
  /** Offers only the parts with pieces in Rusak, for sending broken parts back to a Gudang. */
  readonly from?: 'rusak' | undefined;
  /** Offers to add what was searched for as a new item, for whoever may add one. */
  readonly onAddNew?: ((name: string) => void) | undefined;
  /**
   * Whose goods to offer: 'own' for what the business buys (orders, bills, returns), a supplier's
   * id for that supplier's Titip jual. Absent: every item.
   */
  readonly owner?: string | null | undefined;
  readonly testID?: string | undefined;
}

export function PickPartStep({
  chrome,
  picked,
  title,
  start = '',
  onPick,
  onCancel,
  withRusak = false,
  from,
  onAddNew,
  owner = null,
  testID = 'inventory.pick',
}: PickPartStepProps): React.JSX.Element {
  const inventory = useInventoryRuntime();
  const bleed = useBleed();
  const [text, setText] = useState(start);
  const [reloadNonce, setReloadNonce] = useState(0);
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const query = useInventoryQuery(
    async (rt) =>
      (
        await rt.query('listItems', {
          text: searchText,
          filter: 'active',
          stockOnly: true,
          owner,
          inRusak: from === 'rusak',
          limit: PICK_LIMIT,
        })
      ).rows,
    `pick:${searchText}:${owner ?? ''}:${from ?? ''}:${String(reloadNonce)}`,
  );

  /** A scanned code adds its part when it names exactly one; otherwise it is searched for. */
  const scan = async (): Promise<void> => {
    const code = (await inventory.scanCode?.())?.trim() ?? '';
    if (code === '') return;
    const found = await inventory
      .query('findByCode', { code })
      .then((page) => page.rows)
      .catch(() => []);
    const only = found.length === 1 ? found[0] : undefined;
    const offered = only !== undefined && !only.archived && (from !== 'rusak' || only.rusak > 0);
    if (offered) onPick(only);
    else setText(code);
  };

  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      dirty={false}
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <SearchField
        placeholder={ti('inventory.pick.searchHint')}
        accessibilityLabel={t('core.action.search')}
        clearLabel={ti('inventory.pick.clear')}
        value={text}
        onChangeText={setText}
        scan={
          inventory.scanCode === undefined
            ? undefined
            : {
                label: ti('inventory.pick.scan'),
                onPress: () => void scan(),
                testID: `${testID}.scan`,
              }
        }
        testID={`${testID}.search`}
      />
      <QueryView
        query={query}
        onBack={onCancel}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(rows) =>
          rows.length === 0 ? (
            <Text style={[styles.muted, styles.empty]}>
              {ti(
                searchText !== ''
                  ? 'inventory.pick.noMatches'
                  : from === 'rusak'
                    ? 'inventory.transfer.rusak.pick'
                    : 'inventory.pick.empty',
              )}
            </Text>
          ) : (
            <Rows style={[styles.choices, bleedMargins(bleed)]}>
              {rows.map((row) => (
                <PartChoice
                  key={row.id}
                  row={row}
                  note={picked.has(row.id) ? ti('inventory.pick.onList') : row.code}
                  withRusak={withRusak || from === 'rusak'}
                  onPress={() => onPick(row)}
                  testID={`${testID}.choice.${row.id}`}
                />
              ))}
            </Rows>
          )
        }
      </QueryView>
      {onAddNew === undefined || typed === '' ? null : (
        <View style={styles.addNew}>
          <TextButton
            label={ti('inventory.pick.addNew', { name: typed })}
            icon="add"
            onPress={() => onAddNew(typed)}
            edge="start"
            testID={`${testID}.addNew`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted },
  empty: { marginTop: space.lg },
  choices: { marginTop: space.md },
  addNew: { marginTop: space.md, alignItems: 'flex-start' },
});
